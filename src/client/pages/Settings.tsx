import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, Card, Field, Input, Modal, Select, Tabs, Textarea, Toggle, categoryLabel } from '../components/ui';
import { api, ApiError, type Me, type Preferences } from '../lib/api';
import { useAuth, useTheme, useToast } from '../lib/store';

type Tab = 'profile' | 'preferences' | 'privacy' | 'notifications' | 'account';

const TABS: { id: Tab; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'privacy', label: 'Privacy & location' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'account', label: 'Account' },
];

const VISIBILITY_OPTIONS = [
  { value: 'precise', title: 'Precise', description: 'Customers see your exact position on the map (rounded to ~10 m).' },
  { value: 'approximate', title: 'Approximate', description: 'Your marker is rounded to roughly 400 m. Recommended default.' },
  { value: 'hidden', title: 'Hidden', description: 'You appear in results without any marker or coordinates.' },
] as const;

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card className="mb-4 p-5">
      <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>{title}</h2>
      {description && <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>{description}</p>}
      <div className="mt-3">{children}</div>
    </Card>
  );
}

export default function Settings() {
  useDocumentTitle('Settings');
  const { me, refresh, logout, setMe } = useAuth();
  const { push } = useToast();
  const { setMode } = useTheme();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('profile');
  const [prefs, setPrefs] = useState<Preferences | null>(me?.preferences ?? null);
  const [saving, setSaving] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteForm, setDeleteForm] = useState({ password: '', confirm: '' });
  const [pwOpen, setPwOpen] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  const [profile, setProfile] = useState({
    fullName: me?.user.fullName ?? '',
    city: me?.user.city ?? '',
    phone: me?.user.phone ?? '',
    avatarUrl: me?.user.avatarUrl ?? '',
    bikeMake: me?.riderProfile?.bikeMake ?? '',
    bikeModel: me?.riderProfile?.bikeModel ?? '',
    vehicleCategory: me?.riderProfile?.vehicleCategory ?? 'motorcycle',
    regNumber: '',
    regVisible: me?.riderProfile?.regVisible ?? false,
    operatingArea: me?.riderProfile?.operatingArea ?? '',
    bio: me?.riderProfile?.bio ?? me?.customerProfile?.bio ?? '',
    yearsExperience: me?.riderProfile?.yearsExperience?.toString() ?? '',
    helmetAvailable: me?.riderProfile?.helmetAvailable ?? false,
    homeArea: me?.customerProfile?.homeArea ?? '',
  });

  useEffect(() => {
    if (me?.preferences) setPrefs(me.preferences);
  }, [me?.preferences]);

  const isRider = me?.user.role === 'rider';

  const updatePrefs = async (patch: Partial<Preferences>, key: string) => {
    setPrefs((p) => (p ? { ...p, ...patch } : p));
    setSaving(key);
    try {
      const res = await api.patch<{ preferences: Preferences }>('/preferences', patch);
      setPrefs(res.preferences);
      if (patch.theme) setMode(patch.theme);
      await refresh();
    } catch (err) {
      push({ title: 'Preference not saved', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
      await refresh();
    } finally {
      setSaving(null);
    }
  };

  const saveProfile = async () => {
    setSaving('profile');
    try {
      const payload: any = {
        fullName: profile.fullName.trim(),
        city: profile.city.trim(),
        phone: profile.phone.trim() || undefined,
        avatarUrl: profile.avatarUrl || null,
      };
      if (isRider) {
        payload.rider = {
          bikeMake: profile.bikeMake.trim(),
          bikeModel: profile.bikeModel.trim(),
          vehicleCategory: profile.vehicleCategory,
          regNumber: profile.regNumber.trim() || undefined,
          regVisible: profile.regVisible,
          operatingArea: profile.operatingArea.trim(),
          bio: profile.bio.trim(),
          yearsExperience: profile.yearsExperience ? Number(profile.yearsExperience) : undefined,
          helmetAvailable: profile.helmetAvailable,
        };
      } else {
        payload.customer = { homeArea: profile.homeArea.trim(), bio: profile.bio.trim() };
      }
      const updated = await api.patch<Me>('/profile', payload);
      setMe(updated);
      push({ title: 'Profile saved', tone: 'success' });
    } catch (err) {
      push({ title: 'Could not save profile', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setSaving(null);
    }
  };

  const onAvatar = async (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const scale = Math.max(256 / img.width, 256 / img.height);
        ctx.drawImage(img, (256 - img.width * scale) / 2, (256 - img.height * scale) / 2, img.width * scale, img.height * scale);
        setProfile((p) => ({ ...p, avatarUrl: canvas.toDataURL('image/jpeg', 0.82) }));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const changePassword = async () => {
    try {
      await api.post('/account/password', pwForm);
      setPwOpen(false);
      push({ title: 'Password updated', description: 'Sign in again with your new password.', tone: 'success' });
      await logout();
      navigate('/login');
    } catch (err) {
      push({ title: 'Could not update password', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const downloadData = async () => {
    try {
      const res = await fetch('/api/account/export', { credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `openride-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      push({ title: 'Export downloaded', description: 'A JSON copy of everything this account owns.', tone: 'success' });
    } catch {
      push({ title: 'Could not export', description: 'Try again in a moment.', tone: 'error' });
    }
  };

  const deleteAccount = async () => {
    try {
      await api.post('/account/delete', deleteForm);
      await logout();
      navigate('/');
      push({ title: 'Account deleted', description: 'Your profile and location sharing are removed.', tone: 'info' });
    } catch (err) {
      push({ title: 'Could not delete account', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const blockedCount = useMemo(() => 0, []);

  if (!me || !prefs) return null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" description="Everything here is editable at any time and applies immediately." />

      <div className="mb-4">
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
      </div>

      {tab === 'profile' && (
        <>
          <Section title="Your profile" description="Customers see your name, photo, bike and the notes you add here.">
            <div className="mb-4 flex items-center gap-4">
              <Avatar src={profile.avatarUrl || null} name={profile.fullName || 'You'} size={64} />
              <div>
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>Change photo</Button>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onAvatar(e.target.files?.[0])} />
                <p className="hint">Resized to 256 px before upload.</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name">
                <Input value={profile.fullName} onChange={(e) => setProfile((p) => ({ ...p, fullName: e.target.value }))} maxLength={80} />
              </Field>
              <Field label="City">
                <Input value={profile.city} onChange={(e) => setProfile((p) => ({ ...p, city: e.target.value }))} maxLength={80} />
              </Field>
              <Field label="Mobile number" hint="Used for sign-in. Never shown publicly.">
                <Input value={profile.phone} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} />
              </Field>
              <Field label="Email" hint="Contact a moderator to change your email.">
                <Input value={me.user.email ?? ''} disabled />
              </Field>
            </div>

            {isRider ? (
              <div className="mt-4 rounded-xl border p-4" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                <p className="mb-3 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>Two-wheeler</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Manufacturer">
                    <Input value={profile.bikeMake} onChange={(e) => setProfile((p) => ({ ...p, bikeMake: e.target.value }))} />
                  </Field>
                  <Field label="Model">
                    <Input value={profile.bikeModel} onChange={(e) => setProfile((p) => ({ ...p, bikeModel: e.target.value }))} />
                  </Field>
                  <Field label="Category">
                    <Select value={profile.vehicleCategory} onChange={(e) => setProfile((p) => ({ ...p, vehicleCategory: e.target.value }))}>
                      {['motorcycle', 'scooter', 'moped', 'electric_scooter', 'electric_motorcycle'].map((c) => (
                        <option key={c} value={c}>{categoryLabel(c)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Operating area">
                    <Input value={profile.operatingArea} onChange={(e) => setProfile((p) => ({ ...p, operatingArea: e.target.value }))} placeholder="Shivajinagar, Deccan" />
                  </Field>
                  <Field label="Registration (last 4 stored)" hint={me.riderProfile?.regLast4 ? `Currently ending · ${me.riderProfile.regLast4}` : 'Optional'}>
                    <Input value={profile.regNumber} onChange={(e) => setProfile((p) => ({ ...p, regNumber: e.target.value }))} placeholder="MH12 AB 1234" />
                  </Field>
                  <Field label="Years riding">
                    <Input type="number" min={0} max={70} value={profile.yearsExperience} onChange={(e) => setProfile((p) => ({ ...p, yearsExperience: e.target.value }))} />
                  </Field>
                </div>
                <div className="divider my-2" />
                <Toggle
                  checked={profile.helmetAvailable}
                  onChange={(v) => setProfile((p) => ({ ...p, helmetAvailable: v }))}
                  label="I usually carry a spare helmet"
                  description="Shown as a badge on your card."
                />
                <Toggle
                  checked={profile.regVisible}
                  onChange={(v) => setProfile((p) => ({ ...p, regVisible: v }))}
                  label="Show my registration suffix on my profile"
                  description="Off by default. Only the last 4 characters are stored, never the full plate."
                />
              </div>
            ) : (
              <div className="mt-4">
                <Field label="Usual area">
                  <Input value={profile.homeArea} onChange={(e) => setProfile((p) => ({ ...p, homeArea: e.target.value }))} placeholder="Koregaon Park" />
                </Field>
              </div>
            )}

            <div className="mt-4">
              <Field label={isRider ? 'About you' : 'Note for riders'} hint="Max 400 characters.">
                <Textarea rows={3} maxLength={400} value={profile.bio} onChange={(e) => setProfile((p) => ({ ...p, bio: e.target.value }))} />
              </Field>
            </div>

            <div className="mt-4 flex justify-end">
              <Button loading={saving === 'profile'} onClick={saveProfile}>Save profile</Button>
            </div>
          </Section>
        </>
      )}

      {tab === 'preferences' && (
        <>
          <Section
            title="Contact preferences"
            description={isRider ? 'Decide who is allowed to start a conversation with you.' : 'Defaults applied every time you open the map.'}
          >
            {isRider ? (
              <>
                <Field label="Who can contact me">
                  <Select
                    value={prefs.whoCanContact}
                    onChange={(e) => updatePrefs({ whoCanContact: e.target.value as Preferences['whoCanContact'] }, 'whoCanContact')}
                  >
                    <option value="everyone">Everyone signed in</option>
                    <option value="nearby_only">Only customers within my operating radius</option>
                    <option value="favourites">Only customers I have saved</option>
                    <option value="nobody">Nobody new (existing chats continue)</option>
                  </Select>
                </Field>
                <div className="mt-3">
                  <Field label="Preferred operating distance" hint="Used for “nearby only” messages and shown on your dashboard.">
                    <Select
                      value={String(prefs.operatingRadiusKm)}
                      onChange={(e) => updatePrefs({ operatingRadiusKm: Number(e.target.value) }, 'operatingRadiusKm')}
                    >
                      {[1, 2, 3, 5, 8, 12, 20].map((km) => (
                        <option key={km} value={km}>{km} km</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="divider my-2" />
                <Toggle
                  checked={prefs.showProfileDetails}
                  onChange={(v) => updatePrefs({ showProfileDetails: v }, 'showProfileDetails')}
                  label="Show my profile details"
                  description="When off, customers only see your name, photo and vehicle category."
                />
                <Toggle
                  checked={prefs.discoverable}
                  onChange={(v) => updatePrefs({ discoverable: v }, 'discoverable')}
                  label="Let customers discover me when I'm online"
                  description="Turning this off keeps you online for existing chats but invisible in discovery."
                />
              </>
            ) : (
              <>
                <Field label="Preferred vehicle category">
                  <Select
                    value={prefs.preferredCategory}
                    onChange={(e) => updatePrefs({ preferredCategory: e.target.value as Preferences['preferredCategory'] }, 'preferredCategory')}
                  >
                    <option value="all">Motorcycles and scooters</option>
                    <option value="motorcycle">Motorcycles only</option>
                    <option value="scooter">Scooters only</option>
                  </Select>
                </Field>
                <div className="mt-3">
                  <Field label="Maximum search distance">
                    <Select
                      value={String(prefs.maxDistanceKm)}
                      onChange={(e) => updatePrefs({ maxDistanceKm: Number(e.target.value) }, 'maxDistanceKm')}
                    >
                      {[1, 2, 3, 5, 8, 12, 20, 25].map((km) => (
                        <option key={km} value={km}>{km} km</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="divider my-2" />
                <Toggle
                  checked={prefs.onlineOnly}
                  onChange={(v) => updatePrefs({ onlineOnly: v }, 'onlineOnly')}
                  label="Only show riders who are online now"
                  description="Riders who pause or go offline disappear from discovery automatically."
                />
              </>
            )}
          </Section>

          <Section
            title={isRider ? 'WomenConnect & message requests' : 'WomenConnect & safety'}
            description={
              isRider
                ? 'Optional safety features. WomenConnect visibility is only available after private eligibility review.'
                : 'WomenConnect filters discovery to riders who completed eligibility review. It never substitutes other riders.'
            }
          >
            {isRider ? (
              <>
                <Toggle
                  checked={prefs.womenConnectVisible}
                  onChange={(v) => updatePrefs({ womenConnectVisible: v }, 'womenConnectVisible')}
                  label="Show me in WomenConnect"
                  description={
                    me.verification?.womenConnect.eligible
                      ? 'You stay visible in the general map too. Availability is still yours to control.'
                      : 'Requires WomenConnect eligibility review (Settings → Verification → Level 3).'
                  }
                />
                <div className="divider" />
                <Toggle
                  checked={prefs.messageRequests}
                  onChange={(v) => updatePrefs({ messageRequests: v }, 'messageRequests')}
                  label="Ask me before a new conversation starts"
                  description="First-time customers need your approval. Favourites and existing chats are unaffected."
                />
              </>
            ) : (
              <>
                <Toggle
                  checked={prefs.womenConnectEnabled}
                  onChange={(v) => updatePrefs({ womenConnectEnabled: v }, 'womenConnectEnabled')}
                  label="Prefer verified women riders"
                  description="Filters the live map to riders who chose WomenConnect and passed eligibility review. If none are nearby, we say so instead of showing someone else."
                />
                <div className="divider" />
                <Toggle
                  checked={prefs.notifSafety}
                  onChange={(v) => updatePrefs({ notifSafety: v }, 'notifSafety')}
                  label="Safety notifications"
                  description="Alerts about your cases, verification decisions and check-ins."
                />
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/app/verify" className="btn btn-outline btn-sm">Verification levels</Link>
              <Link to="/app/safety" className="btn btn-ghost btn-sm">Safety centre</Link>
            </div>
          </Section>

          <Section title="Appearance">
            <Field label="Theme">
              <Select value={prefs.theme} onChange={(e) => updatePrefs({ theme: e.target.value as Preferences['theme'] }, 'theme')}>
                <option value="system">Match my device</option>
                <option value="light">Always light</option>
                <option value="dark">Always dark</option>
              </Select>
            </Field>
          </Section>
        </>
      )}

      {tab === 'privacy' && (
        <>
          {isRider && (
            <Section title="Location visibility" description="Applies the next time your position updates (within 30 seconds).">
              <div className="space-y-2">
                {VISIBILITY_OPTIONS.map((opt) => (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border p-3"
                    style={{
                      borderColor: prefs.locationVisibility === opt.value ? 'var(--brand-strong)' : 'var(--border)',
                      background: prefs.locationVisibility === opt.value ? 'color-mix(in srgb, var(--brand) 8%, var(--surface))' : 'var(--surface)',
                    }}
                  >
                    <input
                      type="radio"
                      name="visibility"
                      checked={prefs.locationVisibility === opt.value}
                      onChange={() => updatePrefs({ locationVisibility: opt.value }, 'visibility')}
                      className="mt-0.5 h-4 w-4"
                      style={{ accentColor: 'var(--brand)' }}
                    />
                    <span>
                      <span className="block text-sm font-medium" style={{ color: 'var(--ink)' }}>{opt.title}</span>
                      <span className="block text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>{opt.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </Section>
          )}

          <Section title="Location precision" description="How finely your shared position is represented to customers.">
            <Field label="Approximation radius" hint="Larger values leak less. Distances are always computed from the rounded point, so repeated queries cannot triangulate you.">
              <Select
                value={String(prefs.locationPrecisionKm)}
                onChange={(e) => updatePrefs({ locationPrecisionKm: Number(e.target.value) }, 'locationPrecisionKm')}
              >
                {[0.4, 1, 2, 5].map((km) => (
                  <option key={km} value={km}>{km < 1 ? `${km * 1000} m` : `${km} km`}</option>
                ))}
              </Select>
            </Field>
          </Section>

          <Section title="What OpenRide stores" description="A plain-language summary of your data.">
            <ul className="space-y-2 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <li className="flex gap-2"><Icon name="check" size={14} className="mt-0.5 shrink-0" /> Your profile, vehicle details and preferences — until you delete your account.</li>
              <li className="flex gap-2"><Icon name="check" size={14} className="mt-0.5 shrink-0" /> Your current position, only while you are online. It is overwritten every heartbeat and deleted the moment you pause or go offline.</li>
              <li className="flex gap-2"><Icon name="check" size={14} className="mt-0.5 shrink-0" /> Conversations you take part in, so both sides keep a history.</li>
              <li className="flex gap-2"><Icon name="eyeOff" size={14} className="mt-0.5 shrink-0" /> No location history, no motion trails, no customer coordinates, no advertising identifiers.</li>
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/legal/privacy" className="btn btn-outline btn-sm">Privacy policy</Link>
              <Link to="/app/favourites" className="btn btn-ghost btn-sm">Manage blocked users{blockedCount ? ` (${blockedCount})` : ''}</Link>
            </div>
          </Section>
        </>
      )}

      {tab === 'notifications' && (
        <Section title="Notification preferences" description="In-app notifications are always visible in your inbox; these toggles control alerts.">
          <Toggle checked={prefs.notifMessages} onChange={(v) => updatePrefs({ notifMessages: v }, 'notifMessages')} label="New messages" description="Alert me when someone sends a chat message." />
          <div className="divider" />
          <Toggle checked={prefs.notifNearby} onChange={(v) => updatePrefs({ notifNearby: v }, 'notifNearby')} label="Nearby activity" description="Occasional notices about riders coming online close to you." />
          <div className="divider" />
          <Toggle checked={prefs.notifEmail} onChange={(v) => updatePrefs({ notifEmail: v }, 'notifEmail')} label="Email digests" description="Requires an email address and a configured mail relay — off by default in self-hosted installs." />
          <div className="divider" />
          <Toggle checked={prefs.notifSafety} onChange={(v) => updatePrefs({ notifSafety: v }, 'notifSafety')} label="Safety notifications" description="Case updates, verification decisions and check-in reminders." />
          <div className="divider" />
          <Toggle
            checked={prefs.sosShareLocation}
            onChange={(v) => updatePrefs({ sosShareLocation: v }, 'sosShareLocation')}
            label="Include my location in emergency alerts by default"
            description="You can still change it at the moment of the alert. Emergency alerts never share a location with contacts who are not allowed to see it."
          />
        </Section>
      )}

      {tab === 'account' && (
        <>
          <Section title="Account" description="Signed in with a secure, HTTP-only session cookie.">
            <dl className="grid gap-2 text-xs sm:grid-cols-2" style={{ color: 'var(--ink-2)' }}>
              <div><dt className="font-semibold" style={{ color: 'var(--ink)' }}>Role</dt><dd className="capitalize">{me.user.role}</dd></div>
              <div><dt className="font-semibold" style={{ color: 'var(--ink)' }}>Email</dt><dd>{me.user.email ?? '—'}</dd></div>
              <div><dt className="font-semibold" style={{ color: 'var(--ink)' }}>Mobile</dt><dd>{me.user.phone ?? '—'}</dd></div>
              <div><dt className="font-semibold" style={{ color: 'var(--ink)' }}>Status</dt><dd><Badge tone={me.user.status === 'active' ? 'ok' : 'danger'}>{me.user.status}</Badge></dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setPwOpen(true)}>Change password</Button>
              <Button variant="ghost" size="sm" onClick={async () => { await logout(); navigate('/'); }}>Sign out</Button>
            </div>
          </Section>

          <Section
            title="Your data"
            description="Download a machine-readable copy of everything this account owns: profile, preferences, verification, contacts (masked), cases, appeals and the messages you sent."
          >
            <Button variant="outline" size="sm" icon="download" onClick={downloadData}>Download my data (JSON)</Button>
            <p className="mt-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Positions are never kept as history, so there is no location trail to export. Other people's messages and
              moderator-internal notes are not included.
            </p>
          </Section>

          <Section title="Delete account" description="This cannot be undone. Your profile, photo, vehicle details and location stop existing immediately.">
            <ul className="mb-3 space-y-1 text-xs" style={{ color: 'var(--ink-3)' }}>
              <li>• Your location sharing stops and stored coordinates are wiped.</li>
              <li>• Your trusted contacts, emergency alerts, check-ins, location shares and verification records are deleted.</li>
              <li>• Your profile is anonymised; messages you sent remain visible to the other person as “Deleted user”.</li>
              <li>• All sessions are revoked on every device.</li>
            </ul>
            <Button variant="danger" size="sm" icon="trash" onClick={() => setDeleteOpen(true)}>Delete my account</Button>
          </Section>
        </>
      )}

      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Change password" description="You will be signed out of all devices." footer={<><Button variant="ghost" onClick={() => setPwOpen(false)}>Cancel</Button><Button onClick={changePassword}>Update password</Button></>}>
        <div className="space-y-3">
          <Field label="Current password">
            <Input type="password" value={pwForm.currentPassword} onChange={(e) => setPwForm((f) => ({ ...f, currentPassword: e.target.value }))} />
          </Field>
          <Field label="New password" hint="At least 10 characters.">
            <Input type="password" value={pwForm.newPassword} onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your account?"
        description="Type DELETE and confirm your password. This action is immediate and cannot be reversed."
        footer={<><Button variant="ghost" onClick={() => setDeleteOpen(false)}>Keep my account</Button><Button variant="danger" onClick={deleteAccount} disabled={deleteForm.confirm !== 'DELETE' || !deleteForm.password}>Delete forever</Button></>}
      >
        <div className="space-y-3">
          <Field label="Password">
            <Input type="password" value={deleteForm.password} onChange={(e) => setDeleteForm((f) => ({ ...f, password: e.target.value }))} />
          </Field>
          <Field label="Type DELETE to confirm">
            <Input value={deleteForm.confirm} onChange={(e) => setDeleteForm((f) => ({ ...f, confirm: e.target.value }))} placeholder="DELETE" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
