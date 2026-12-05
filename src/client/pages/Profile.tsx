import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, Card, Modal, Textarea, categoryLabel, relativeTime } from '../components/ui';
import { SafetyMenu } from '../components/people';
import { VerificationBadges } from '../components/VerificationBadges';
import { api, ApiError, type RiderPublicProfile } from '../lib/api';
import { useAuth, useToast } from '../lib/store';
import { loadStoredOrigin } from '../lib/geo';

export function RiderProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [rider, setRider] = useState<RiderPublicProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [messageOpen, setMessageOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  useDocumentTitle(rider ? rider.fullName : 'Rider profile');

  const load = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await api.get<RiderPublicProfile>(`/riders/${id}`);
      setRider(res);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load this profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleFavourite = async () => {
    if (!rider) return;
    try {
      if (rider.favourite) await api.del(`/favourites/${rider.id}`);
      else await api.post(`/favourites/${rider.id}`);
      setRider({ ...rider, favourite: !rider.favourite });
      push({ title: rider.favourite ? 'Removed from favourites' : 'Saved to favourites', tone: 'success' });
    } catch {
      push({ title: 'Could not update favourites', tone: 'error' });
    }
  };

  const startConversation = async () => {
    if (!rider) return;
    setSending(true);
    try {
      const origin = loadStoredOrigin();
      const res = await api.post<{ conversationId: string }>('/conversations', {
        peerId: rider.id,
        message: draft.trim() || undefined,
        origin: origin ?? undefined,
      });
      setMessageOpen(false);
      navigate(`/app/chat/${res.conversationId}`);
    } catch (err) {
      push({ title: 'Could not start the conversation', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <div className="mx-auto max-w-2xl"><div className="skeleton h-64 rounded-2xl" /></div>;
  }
  if (error || !rider) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-sm font-medium" style={{ color: 'var(--danger)' }}>{error ?? 'Rider not found.'}</p>
        <Button className="mt-3" size="sm" variant="ghost" onClick={() => navigate(-1)}>Go back</Button>
      </div>
    );
  }

  const isCustomer = me?.user.role === 'customer';
  const isSelf = me?.user.id === rider.id;

  return (
    <div className="mx-auto max-w-2xl">
      <button onClick={() => navigate(-1)} className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
        <Icon name="arrowLeft" size={13} /> Back
      </button>

      <Card className="overflow-hidden">
        <div className="h-24 w-full" style={{ background: 'linear-gradient(120deg, var(--surface-3), color-mix(in srgb, var(--brand) 25%, var(--surface-3)))' }} />
        <div className="-mt-10 px-5 pb-5">
          <div className="flex items-end justify-between gap-3">
            <Avatar src={rider.avatarUrl} name={rider.fullName} size={76} className="shadow-float" />
            <div className="mb-1 flex items-center gap-2">
              {rider.online ? <Badge tone="ok">Online now</Badge> : <Badge tone="neutral">Offline</Badge>}
              {rider.demo && <Badge tone="warn">Demo rider</Badge>}
            </div>
          </div>

          <h1 className="mt-3 text-xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{rider.fullName}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px]" style={{ color: 'var(--ink-2)' }}>
            <span className="inline-flex items-center gap-1">
              <Icon name={rider.category.includes('scooter') || rider.category === 'moped' ? 'scooter' : 'bike'} size={14} />
              {rider.bikeMake} {rider.bikeModel}
            </span>
            <span style={{ color: 'var(--ink-3)' }}>· {categoryLabel(rider.category)}</span>
            {rider.operatingArea && <span style={{ color: 'var(--ink-3)' }}>· {rider.operatingArea}</span>}
          </p>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {rider.helmetAvailable && <Badge tone="brand">Spare helmet</Badge>}
            {rider.yearsExperience ? <Badge tone="neutral">{rider.yearsExperience} years riding</Badge> : null}
            {rider.regLast4 && <Badge tone="neutral">Reg ····{rider.regLast4}</Badge>}
            {rider.approximateLocation && <Badge tone="info">Approximate location</Badge>}
            {rider.locationHidden && <Badge tone="neutral">Location hidden</Badge>}
          </div>

          {rider.bio && (
            <p className="mt-4 rounded-xl border p-3 text-sm leading-relaxed" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
              {rider.bio}
            </p>
          )}

          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt style={{ color: 'var(--ink-3)' }}>City</dt>
              <dd className="font-medium" style={{ color: 'var(--ink)' }}>{rider.city || '—'}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--ink-3)' }}>Member since</dt>
              <dd className="font-medium" style={{ color: 'var(--ink)' }}>{new Date(rider.memberSince).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--ink-3)' }}>Last position update</dt>
              <dd className="font-medium" style={{ color: 'var(--ink)' }}>{rider.online ? relativeTime(rider.lastSeenAt) : 'not sharing'}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--ink-3)' }}>Messages</dt>
              <dd className="font-medium" style={{ color: 'var(--ink)' }}>{rider.canMessage ? 'open to new messages' : 'restricted'}</dd>
            </div>
          </dl>

          {!isSelf && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button icon="chat" onClick={() => setMessageOpen(true)} disabled={!rider.canMessage || rider.blocked}>
                Message
              </Button>
              {isCustomer && (
                <Button variant="outline" onClick={toggleFavourite} icon="heart">
                  {rider.favourite ? 'Saved' : 'Save favourite'}
                </Button>
              )}
              <SafetyMenu userId={rider.id} name={rider.fullName} onBlocked={() => navigate(isCustomer ? '/app/customer' : '/app/rider')} />
            </div>
          )}
          {isSelf && (
            <Link to="/app/settings" className="btn btn-outline mt-5">Edit my profile</Link>
          )}

          {!rider.canMessage && !isSelf && (
            <p className="mt-3 rounded-lg px-3 py-2 text-xs" style={{ background: 'var(--surface-2)', color: 'var(--ink-3)' }}>
              This rider has restricted who can start new conversations. You can still save them (if you are a customer)
              and try again later.
            </p>
          )}
        </div>
      </Card>

      <div className="mt-3 rounded-xl border px-4 py-3 text-[11px] leading-relaxed" style={{ borderColor: 'var(--border)', color: 'var(--ink-3)' }}>
        OpenRide does not book, price or confirm rides. Anything you agree with this rider — route, timing, any
        contribution — is strictly between the two of you. Never share OTPs or payment PINs.
      </div>

      <Modal
        open={messageOpen}
        onClose={() => setMessageOpen(false)}
        title={`Message ${rider.fullName}`}
        description="Introduce yourself. This opens a private one-to-one conversation."
        footer={<><Button variant="ghost" onClick={() => setMessageOpen(false)}>Cancel</Button><Button loading={sending} onClick={startConversation} icon="send">Send</Button></>}
      >
        <Textarea rows={4} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Hi ${rider.fullName.split(' ')[0]}, are you free around ${rider.operatingArea || 'this area'} later?`} />
      </Modal>
    </div>
  );
}

export function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<{ id: string; fullName: string; avatarUrl: string | null; city: string | null; homeArea: string | null; bio: string | null; memberSince: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  useDocumentTitle(profile ? profile.fullName : 'Customer profile');

  useEffect(() => {
    if (!id) return;
    api
      .get<any>(`/customers/${id}`)
      .then(setProfile)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load this profile.'));
  }, [id]);

  const message = async () => {
    if (!profile) return;
    try {
      const res = await api.post<{ conversationId: string }>('/conversations', { peerId: profile.id, message: draft.trim() || undefined });
      setOpen(false);
      navigate(`/app/chat/${res.conversationId}`);
    } catch (err) {
      push({ title: 'Could not open the conversation', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  if (error) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-sm font-medium" style={{ color: 'var(--danger)' }}>{error}</p>
        <Button className="mt-3" size="sm" variant="ghost" onClick={() => navigate(-1)}>Go back</Button>
      </div>
    );
  }
  if (!profile) return <div className="mx-auto max-w-2xl"><div className="skeleton h-48 rounded-2xl" /></div>;

  return (
    <div className="mx-auto max-w-2xl">
      <button onClick={() => navigate(-1)} className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
        <Icon name="arrowLeft" size={13} /> Back
      </button>
      <Card className="p-5">
        <div className="flex items-center gap-4">
          <Avatar src={profile.avatarUrl} name={profile.fullName} size={64} />
          <div>
            <h1 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{profile.fullName}</h1>
            <p className="text-[12px]" style={{ color: 'var(--ink-3)' }}>
              Customer · {profile.homeArea || profile.city || 'Pune'} · since {new Date(profile.memberSince).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
            </p>
          </div>
        </div>
        {profile.bio && (
          <p className="mt-4 rounded-xl border p-3 text-sm leading-relaxed" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
            {profile.bio}
          </p>
        )}
        <div className="mt-4 rounded-xl border p-3 text-[11px] leading-relaxed" style={{ borderColor: 'var(--border)', color: 'var(--ink-3)' }}>
          <Icon name="lock" size={12} className="mr-1 inline" />
          Customer locations are never stored or shared. This profile is visible to you because you share a conversation.
        </div>
        {me?.user.role === 'rider' && (
          <div className="mt-4 flex gap-2">
            <Button size="sm" icon="chat" onClick={() => setOpen(true)}>Message</Button>
            <SafetyMenu userId={profile.id} name={profile.fullName} compactText />
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={`Message ${profile.fullName}`} footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={message} icon="send">Send</Button></>}>
        <Textarea rows={3} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Reply to their message…" />
      </Modal>
    </div>
  );
}
