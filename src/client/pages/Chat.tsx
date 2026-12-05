import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, EmptyState, relativeTime, clockTime } from '../components/ui';
import { SafetyMenu } from '../components/people';
import { api, ApiError, type ChatMessage, type ConversationSummary } from '../lib/api';
import { useAuth, useRealtime, useToast } from '../lib/store';

interface Thread {
  conversation: { id: string; createdAt: string };
  peer: ConversationSummary['peer'];
  messages: ChatMessage[];
}

export default function Chat() {
  const { id } = useParams<{ id?: string }>();
  const { me } = useAuth();
  const { push } = useToast();
  const { on, connected } = useRealtime();
  const navigate = useNavigate();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [requests, setRequests] = useState<ConversationSummary[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeId = id ?? null;

  useDocumentTitle(thread ? thread.peer.fullName : 'Messages');

  const loadConversations = useCallback(async () => {
    try {
      const res = await api.get<{ conversations: ConversationSummary[]; requests?: ConversationSummary[] }>('/conversations');
      setConversations(res.conversations);
      setRequests(res.requests ?? []);
    } catch {
      /* keep previous */
    }
  }, []);

  const loadThread = useCallback(async (conversationId: string) => {
    setLoadingThread(true);
    try {
      const res = await api.get<Thread>(`/conversations/${conversationId}/messages`);
      setThread(res);
      setError(null);
      await api.post(`/conversations/${conversationId}/read`);
      setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)));
    } catch (err) {
      setThread(null);
      setError(err instanceof ApiError ? err.message : 'Could not open this conversation.');
    } finally {
      setLoadingThread(false);
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (activeId) loadThread(activeId);
    else setThread(null);
  }, [activeId, loadThread]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread?.messages.length, activeId]);

  /* realtime */
  useEffect(() => {
    const offNew = on('message:new', (payload: { conversationId: string; message: ChatMessage }) => {
      const isActive = payload.conversationId === activeId;
      if (isActive) {
        setThread((prev) => {
          if (!prev || prev.messages.some((m) => m.id === payload.message.id)) return prev;
          return {
            ...prev,
            messages: [
              ...prev.messages,
              { ...payload.message, mine: payload.message.senderId === me?.user.id, readAt: null },
            ],
          };
        });
        if (payload.message.senderId !== me?.user.id) {
          api.post(`/conversations/${payload.conversationId}/read`).catch(() => undefined);
        }
      } else if (payload.message.senderId !== me?.user.id) {
        push({ title: 'New message', description: payload.message.body.slice(0, 80), tone: 'info' });
      }
      loadConversations();
    });
    const offRead = on('message:read', (payload: { conversationId: string; at: string }) => {
      if (payload.conversationId !== activeId) return;
      setThread((prev) =>
        prev
          ? { ...prev, messages: prev.messages.map((m) => (m.mine && !m.readAt ? { ...m, readAt: payload.at } : m)) }
          : prev,
      );
    });
    return () => {
      offNew();
      offRead();
    };
  }, [on, activeId, me?.user.id, push, loadConversations]);

  /* Fallback polling when the realtime stream is unavailable (or restricted). */
  useEffect(() => {
    if (connected || !activeId) return;
    const pollThread = window.setInterval(async () => {
      try {
        const res = await api.get<Thread>(`/conversations/${activeId}/messages`);
        setThread((prev) =>
          prev && prev.messages.length === res.messages.length && prev.messages.at(-1)?.id === res.messages.at(-1)?.id
            ? prev
            : res,
        );
      } catch {
        /* ignore transient errors */
      }
    }, 5000);
    const pollList = window.setInterval(() => loadConversations(), 10000);
    return () => {
      window.clearInterval(pollThread);
      window.clearInterval(pollList);
    };
  }, [connected, activeId, loadConversations]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !draft.trim() || sending) return;
    setSending(true);
    const body = draft.trim();
    setDraft('');
    try {
      const res = await api.post<{ message: ChatMessage }>(`/conversations/${activeId}/messages`, { body });
      setThread((prev) =>
        prev && !prev.messages.some((m) => m.id === res.message.id)
          ? { ...prev, messages: [...prev.messages, { ...res.message, mine: true }] }
          : prev,
      );
      loadConversations();
    } catch (err) {
      setDraft(body);
      push({ title: 'Message not sent', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setSending(false);
    }
  };

  const decideRequest = async (id: string, decision: 'accept' | 'decline') => {
    try {
      await api.post(`/conversations/${id}/${decision}`);
      push({
        title: decision === 'accept' ? 'Request accepted' : 'Request declined',
        description: decision === 'accept' ? 'You can message each other now.' : 'They cannot send another request for 30 days.',
        tone: 'success',
      });
      await loadConversations();
    } catch (err) {
      push({ title: 'Could not update', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const totalUnread = useMemo(() => conversations.reduce((n, c) => n + c.unreadCount, 0), [conversations]);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="grid overflow-hidden rounded-2xl border lg:h-[calc(100vh-140px)] lg:grid-cols-[320px_1fr]" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        {/* conversation list */}
        <aside className={`border-b lg:border-b-0 lg:border-r ${activeId ? 'hidden lg:block' : 'block'}`} style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border)' }}>
            <div>
              <h1 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Messages</h1>
              <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {conversations.length} conversation{conversations.length === 1 ? '' : 's'}
                {totalUnread > 0 ? ` · ${totalUnread} unread` : ''}
              </p>
            </div>
            <span className="grid h-7 w-7 place-items-center rounded-full" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
              <Icon name="chat" size={14} />
            </span>
          </div>
          {requests.length > 0 && (
            <div className="border-b px-3 py-2" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--brand) 6%, transparent)' }}>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-2)' }}>
                <Icon name="shield" size={11} /> Requests ({requests.length})
              </p>
              <ul className="space-y-1.5">
                {requests.map((r) => (
                  <li key={r.id} className="rounded-lg border p-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
                    <p className="truncate text-[12px] font-semibold" style={{ color: 'var(--ink)' }}>{r.peer.fullName}</p>
                    <p className="line-clamp-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>{r.lastMessage?.body ?? 'Would like to connect.'}</p>
                    <div className="mt-1.5 flex gap-1.5">
                      <button className="btn btn-primary btn-sm" onClick={() => decideRequest(r.id, 'accept')}>Accept</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => decideRequest(r.id, 'decline')}>Decline</button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="max-h-[calc(100vh-260px)] overflow-y-auto lg:max-h-none lg:h-[calc(100%-57px)]">
            {conversations.length === 0 && (
              <div className="p-4">
                <EmptyState
                  icon="chat"
                  title="No conversations yet"
                  description={
                    me?.user.role === 'customer'
                      ? 'Find a rider on the map and send the first message.'
                      : 'Customers who message you will appear here.'
                  }
                  action={
                    me?.user.role === 'customer' ? (
                      <Link to="/app/customer" className="btn btn-primary btn-sm">Open the map</Link>
                    ) : undefined
                  }
                />
              </div>
            )}
            <ul>
              {conversations.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => navigate(`/app/chat/${c.id}`)}
                    className="flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors hover:opacity-90"
                    style={{
                      borderColor: 'var(--border)',
                      background: c.id === activeId ? 'var(--surface-2)' : 'transparent',
                    }}
                  >
                    <div className="relative">
                      <Avatar src={c.peer.avatarUrl} name={c.peer.fullName} size={38} />
                      <span
                        className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2"
                        style={{ background: c.peer.online ? 'var(--ok)' : 'var(--ink-3)', borderColor: 'var(--surface)' }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>{c.peer.fullName}</p>
                        <span className="shrink-0 text-[10px]" style={{ color: 'var(--ink-3)' }}>
                          {relativeTime(c.lastMessage?.createdAt || c.createdAt)}
                        </span>
                      </div>
                      <p className="truncate text-[11px]" style={{ color: c.unreadCount ? 'var(--ink)' : 'var(--ink-3)' }}>
                        {c.lastMessage ? `${c.lastMessage.mine ? 'You: ' : ''}${c.lastMessage.body}` : 'Say hello'}
                      </p>
                    </div>
                    {c.unreadCount > 0 && <Badge tone="brand">{c.unreadCount}</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        {/* thread */}
        <section className={`flex min-h-[60vh] flex-col ${activeId ? 'flex' : 'hidden lg:flex'}`}>
          {!activeId && (
            <div className="m-auto max-w-sm p-8 text-center">
              <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
                <Icon name="chat" size={22} />
              </span>
              <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Pick a conversation</p>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                Messages are one-to-one and only visible to the two people in the thread. OpenRide never inserts
                booking or payment steps into your chat.
              </p>
            </div>
          )}

          {activeId && loadingThread && !thread && (
            <div className="m-auto text-sm" style={{ color: 'var(--ink-3)' }}>Opening conversation…</div>
          )}

          {activeId && error && (
            <div className="m-auto max-w-sm p-6 text-center">
              <p className="text-sm font-medium" style={{ color: 'var(--danger)' }}>{error}</p>
              <Button className="mt-3" size="sm" variant="ghost" onClick={() => navigate('/app/chat')}>Back to inbox</Button>
            </div>
          )}

          {thread && (
            <>
              <header className="flex items-center gap-3 border-b px-3 py-2.5" style={{ borderColor: 'var(--border)' }}>
                <button onClick={() => navigate('/app/chat')} className="grid h-8 w-8 place-items-center rounded-lg lg:hidden" aria-label="Back to inbox" style={{ color: 'var(--ink-2)' }}>
                  <Icon name="arrowLeft" size={17} />
                </button>
                <Link to={thread.peer.role === 'rider' ? `/r/${thread.peer.id}` : `/u/${thread.peer.id}`} className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Avatar src={thread.peer.avatarUrl} name={thread.peer.fullName} size={36} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>{thread.peer.fullName}</span>
                    <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: thread.peer.online ? 'var(--ok)' : 'var(--ink-3)' }} />
                      {thread.peer.online ? 'Online now' : 'Offline'}
                      {thread.peer.vehicle && ` · ${thread.peer.vehicle}`}
                    </span>
                  </span>
                </Link>
                <SafetyMenu
                  userId={thread.peer.id}
                  name={thread.peer.fullName}
                  compactText
                  onBlocked={() => {
                    navigate('/app/chat');
                    loadConversations();
                  }}
                />
              </header>

              <div ref={scrollRef} className="flex-1 space-y-2.5 overflow-y-auto p-4" style={{ background: 'var(--bg)' }}>
                <div className="mx-auto max-w-md rounded-xl border px-3 py-2 text-center text-[10px] leading-relaxed" style={{ borderColor: 'var(--border)', color: 'var(--ink-3)', background: 'var(--surface)' }}>
                  OpenRide does not arrange, price or confirm trips. Agree everything directly, and never share OTPs or
                  payment PINs.
                </div>
                {(thread as any).conversation?.status === 'pending' && (
                  <div className="mx-auto max-w-md rounded-xl border px-3 py-2 text-center text-[11px]" style={{ borderColor: 'var(--warn)', color: 'var(--ink-2)', background: 'var(--surface)' }}>
                    {(thread as any).conversation.requestedByMe
                      ? 'Your message is waiting for approval. You can send more once they accept.'
                      : 'This person would like to connect. Accept or decline in the request panel.'}
                  </div>
                )}
                {thread.messages.map((m, i) => {
                  const prev = thread.messages[i - 1];
                  const showAuthor = !prev || prev.senderId !== m.senderId;
                  return (
                    <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                      <div className="max-w-[82%] sm:max-w-[70%]">
                        {showAuthor && !m.mine && (
                          <p className="mb-0.5 pl-1 text-[10px] font-medium" style={{ color: 'var(--ink-3)' }}>{thread.peer.fullName}</p>
                        )}
                        <div
                          className="rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed"
                          style={{
                            background: m.mine ? 'var(--brand)' : 'var(--surface)',
                            color: m.mine ? 'var(--brand-ink)' : 'var(--ink)',
                            border: m.mine ? '1px solid transparent' : '1px solid var(--border)',
                            borderBottomRightRadius: m.mine ? 6 : undefined,
                            borderBottomLeftRadius: m.mine ? undefined : 6,
                          }}
                        >
                          <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        </div>
                        <p className={`mt-0.5 text-[10px] ${m.mine ? 'text-right pr-1' : 'pl-1'}`} style={{ color: 'var(--ink-3)' }}>
                          {clockTime(m.createdAt)}
                          {m.mine && (m.readAt ? ' · read' : ' · sent')}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={send} className="flex items-end gap-2 border-t p-3" style={{ borderColor: 'var(--border)' }}>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      send(e as unknown as React.FormEvent);
                    }
                  }}
                  rows={1}
                  maxLength={1000}
                  placeholder="Write a message…"
                  aria-label="Message"
                  className="input max-h-32 min-h-[42px] flex-1 resize-none py-2.5"
                />
                <Button type="submit" loading={sending} disabled={!draft.trim()} aria-label="Send message">
                  <Icon name="send" size={16} />
                </Button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
