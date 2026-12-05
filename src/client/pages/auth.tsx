import React, { useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Icon, Logo } from '../components/icons';
import { Avatar, Button, Field, Input, Select, Textarea, Toggle, categoryLabel } from '../components/ui';
import { api, ApiError, type Me } from '../lib/api';
import { useAuth, useTheme } from '../lib/store';
import { useDocumentTitle } from '../components/AppShell';

const VEHICLES = [
  { value: 'motorcycle', label: 'Motorcycle' },
  { value: 'scooter', label: 'Scooter' },
  { value: 'moped', label: 'Moped' },
  { value: 'electric_scooter', label: 'Electric scooter' },
  { value: 'electric_motorcycle', label: 'Electric motorcycle' },
];

function AuthLayout({ children, side }: { children: React.ReactNode; side: React.ReactNode }) {
  return (
    <div className="grid min-h-full lg:grid-cols-[1fr_0.85fr]" style={{ background: 'var(--bg)' }}>
      <div className="flex flex-col px-4 py-6 sm:px-8 lg:px-14">
        <div className="flex items-center justify-between">
          <Link to="/" aria-label="OpenRide home">
            <Logo />
          </Link>
          <Link to="/" className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Back to site
          </Link>
        </div>
        <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-10">{children}</div>
        <p className="text-center text-[11px]" style={{ color: 'var(--ink-3)' }}>
          Discovery & communication only — no bookings, no fares, no commission.
        </p>
      </div>
      <aside className="relative hidden overflow-hidden border-l p-10 lg:flex lg:flex-col lg:justify-between" style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}>
        <div className="pointer-events-none absolute inset-0 opacity-[0.55]" aria-hidden="true">
          <svg width="100%" height="100%" viewBox="0 0 400 600" preserveAspectRatio="xMidYMid slice">
            <g fill="none" stroke="var(--border)" strokeWidth="1">
              {Array.from({ length: 14 }).map((_, i) => (
                <path key={i} d={`M-20 ${40 + i * 42} C 120 ${10 + i * 44}, 260 ${90 + i * 40}, 420 ${30 + i * 42}`} />
              ))}
              {Array.from({ length: 8 }).map((_, i) => (
                <path key={`v${i}`} d={`M${30 + i * 48} -20 L${60 + i * 44} 620`} opacity="0.5" />
              ))}
            </g>
            <g>
              <circle cx="120" cy="200" r="26" fill="var(--brand)" opacity="0.16" />
              <circle cx="120" cy="200" r="11" fill="var(--surface)" stroke="var(--brand)" strokeWidth="2.5" />
              <circle cx="290" cy="380" r="26" fill="var(--brand)" opacity="0.16" />
              <circle cx="290" cy="380" r="11" fill="var(--surface)" stroke="var(--brand)" strokeWidth="2.5" />
            </g>
          </svg>
        </div>
        <div className="relative">{side}</div>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Role selection                                                      */
/* ------------------------------------------------------------------ */

export function JoinPage() {
  useDocumentTitle('Join OpenRide');
  const { me } = useAuth();
  if (me) return <Navigate to={me.user.role === 'rider' ? '/app/rider' : me.user.role === 'customer' ? '/app/customer' : '/admin'} replace />;

  return (
    <AuthLayout
      side={
        <div>
          <h2 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
            Two roles. One honest map.
          </h2>
          <p className="mt-3 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            Riders control their visibility. Customers control their search. Nobody is booked, priced or dispatched by
            OpenRide.
          </p>
          <ul className="mt-6 space-y-3">
            {[
              'Locations expire automatically',
              'Blocking is instant and two-way',
              'No commission, no wallet, no fares',
            ].map((t) => (
              <li key={t} className="flex items-center gap-2 text-sm" style={{ color: 'var(--ink-2)' }}>
                <Icon name="check" size={15} /> {t}
              </li>
            ))}
          </ul>
        </div>
      }
    >
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
          How will you use OpenRide?
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--ink-2)' }}>
          Pick a role to create your account. You can't switch roles later — the two experiences are deliberately separate.
        </p>

        <div className="mt-7 space-y-3">
          <Link
            to="/signup/rider"
            className="group flex items-start gap-4 rounded-2xl border p-5 transition-colors"
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}>
              <Icon name="bike" size={20} />
            </span>
            <span className="flex-1">
              <span className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>
                I ride a two-wheeler
                <Icon name="chevronRight" size={15} className="transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="mt-1 block text-[13px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                Register your motorcycle, scooter or e-scooter, then choose exactly when you appear online.
              </span>
            </span>
          </Link>

          <Link
            to="/signup/customer"
            className="group flex items-start gap-4 rounded-2xl border p-5 transition-colors"
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ background: 'var(--surface-3)', color: 'var(--ink)' }}>
              <Icon name="compass" size={20} />
            </span>
            <span className="flex-1">
              <span className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>
                I'm looking for a rider nearby
                <Icon name="chevronRight" size={15} className="transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="mt-1 block text-[13px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                Open a live map of riders who chose to be visible, view profiles and start a conversation.
              </span>
            </span>
          </Link>
        </div>

        <p className="mt-6 text-center text-sm" style={{ color: 'var(--ink-2)' }}>
          Already have an account?{' '}
          <Link to="/login" className="link font-medium">Sign in</Link>
        </p>
      </div>
    </AuthLayout>
  );
}

/* ------------------------------------------------------------------ */
/* Sign up                                                             */
/* ------------------------------------------------------------------ */

function fileToAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('That file is not an image'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read that file'));
    reader.readAsDataURL(file);
  });
}

function passwordScore(pw: string): { score: number; label: string } {
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'];
  return { score, label: labels[Math.min(score, 5)] };
}

export function SignupPage() {
  const { role: roleParam } = useParams<{ role: string }>();
  const role = roleParam === 'rider' ? 'rider' : 'customer';
  useDocumentTitle(role === 'rider' ? 'Create a rider account' : 'Create a customer account');
  const { setMe, adoptSession } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    city: 'Pune',
    avatarUrl: '',
    bikeMake: '',
    bikeModel: '',
    vehicleCategory: 'motorcycle',
    regNumber: '',
    operatingArea: '',
    bio: '',
    yearsExperience: '',
    helmetAvailable: false,
    homeArea: '',
  });
  const [agree, setAgree] = useState(false);
  const [licence, setLicence] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const pw = useMemo(() => passwordScore(form.password), [form.password]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setMessage(null);

    const local: Record<string, string> = {};
    if (form.fullName.trim().length < 2) local.fullName = 'Enter your full name.';
    if (!form.email.trim() && !form.phone.trim()) local.email = 'Add an email or a mobile number.';
    if (form.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) local.email = 'That email looks incomplete.';
    if (form.password.length < 10) local.password = 'Use at least 10 characters.';
    if (!agree) local.agree = 'Please accept the terms and privacy policy.';
    if (role === 'rider') {
      if (!form.bikeMake.trim()) local.bikeMake = 'Add the manufacturer.';
      if (!form.bikeModel.trim()) local.bikeModel = 'Add the model.';
      if (!licence) local.licence = 'Riders must confirm a valid licence and insurance.';
    }
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }

    setBusy(true);
    try {
      const payload: any = {
        role,
        fullName: form.fullName.trim(),
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        password: form.password,
        city: form.city.trim() || undefined,
        avatarUrl: form.avatarUrl || undefined,
      };
      if (role === 'rider') {
        payload.rider = {
          bikeMake: form.bikeMake.trim(),
          bikeModel: form.bikeModel.trim(),
          vehicleCategory: form.vehicleCategory,
          regNumber: form.regNumber.trim() || undefined,
          operatingArea: form.operatingArea.trim() || undefined,
          bio: form.bio.trim() || undefined,
          yearsExperience: form.yearsExperience ? Number(form.yearsExperience) : undefined,
          helmetAvailable: form.helmetAvailable,
        };
      } else {
        payload.customer = { homeArea: form.homeArea.trim() || undefined, bio: form.bio.trim() || undefined };
      }
      const me = await api.post<Me & { sessionToken?: string }>('/auth/signup', payload);
      adoptSession(me);
      setMe(me);
      navigate(role === 'rider' ? '/app/rider' : '/app/customer', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.issues?.length) {
          const map: Record<string, string> = {};
          for (const issue of err.issues) map[issue.path] = issue.message;
          setErrors(map);
        }
        setMessage(err.message);
      } else {
        setMessage('Could not create the account. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const onAvatar = async (file?: File) => {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setMessage('Please choose an smaller image (under 6 MB).');
      return;
    }
    try {
      const url = await fileToAvatar(file);
      setForm((f) => ({ ...f, avatarUrl: url }));
    } catch {
      setMessage('That file could not be used as a photo.');
    }
  };

  return (
    <AuthLayout
      side={
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>
            {role === 'rider' ? 'Rider account' : 'Customer account'}
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
            {role === 'rider' ? 'Your bike, your call.' : 'See who is around, right now.'}
          </h2>
          <ul className="mt-5 space-y-3 text-sm" style={{ color: 'var(--ink-2)' }}>
            {(role === 'rider'
              ? [
                  'Only two-wheelers are permitted',
                  'Availability is a switch you own',
                  'Choose precise, approximate or hidden location',
                  'Decide who may start a conversation',
                ]
              : [
                  'No booking flow to fight through',
                  'Filter by motorcycle or scooter',
                  'Your location is never stored',
                  'Save favourites and message directly',
                ]
            ).map((t) => (
              <li key={t} className="flex items-start gap-2">
                <Icon name="check" size={15} className="mt-0.5 shrink-0" /> {t}
              </li>
            ))}
          </ul>
        </div>
      }
    >
      <div>
        <Link to="/join" className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          <Icon name="arrowLeft" size={13} /> Change role
        </Link>
        <h1 className="text-[26px] font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
          {role === 'rider' ? 'Create your rider account' : 'Create your customer account'}
        </h1>
        <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-2)' }}>
          Takes about a minute. Nothing is charged, ever.
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
          <div className="flex items-center gap-4">
            <Avatar src={form.avatarUrl || null} name={form.fullName || 'New user'} size={56} />
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                {form.avatarUrl ? 'Change photo' : role === 'rider' ? 'Add profile photo' : 'Add photo (optional)'}
              </Button>
              {form.avatarUrl && (
                <button type="button" onClick={() => setForm((f) => ({ ...f, avatarUrl: '' }))} className="ml-2 text-xs" style={{ color: 'var(--ink-3)' }}>
                  Remove
                </button>
              )}
              <p className="hint">JPG or PNG. Stored inline, resized to 256 px.</p>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onAvatar(e.target.files?.[0])} />
            </div>
          </div>

          <Field label="Full name" error={errors.fullName}>
            <Input value={form.fullName} onChange={set('fullName')} autoComplete="name" placeholder="e.g. Arjun Deshmukh" invalid={!!errors.fullName} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" error={errors.email} hint="Email or mobile — at least one.">
              <Input type="email" value={form.email} onChange={set('email')} autoComplete="email" placeholder="you@example.com" invalid={!!errors.email} />
            </Field>
            <Field label="Mobile">
              <Input type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="98765 43210" />
            </Field>
          </div>

          <Field label="Password" error={errors.password} hint={form.password ? `${pw.label} · at least 10 characters` : 'At least 10 characters, with letters and numbers.'}>
            <Input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" placeholder="••••••••••" invalid={!!errors.password} />
          </Field>
          {form.password && (
            <div className="-mt-2 flex gap-1" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <span key={i} className="h-1 flex-1 rounded-full" style={{ background: i < pw.score ? (pw.score <= 2 ? 'var(--warn)' : 'var(--ok)') : 'var(--surface-3)' }} />
              ))}
            </div>
          )}

          <Field label="City">
            <Input value={form.city} onChange={set('city')} placeholder="Pune" autoComplete="address-level2" />
          </Field>

          {role === 'rider' ? (
            <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
              <p className="mb-3 flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
                <Icon name="bike" size={15} /> Your two-wheeler
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Manufacturer" error={errors.bikeMake}>
                  <Input value={form.bikeMake} onChange={set('bikeMake')} placeholder="Bajaj / Honda / TVS" invalid={!!errors.bikeMake} />
                </Field>
                <Field label="Model" error={errors.bikeModel}>
                  <Input value={form.bikeModel} onChange={set('bikeModel')} placeholder="Pulsar 150" invalid={!!errors.bikeModel} />
                </Field>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Category">
                  <Select value={form.vehicleCategory} onChange={set('vehicleCategory')}>
                    {VEHICLES.map((v) => (
                      <option key={v.value} value={v.value}>{v.label}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Registration (optional)" hint="Only the last 4 characters are stored.">
                  <Input value={form.regNumber} onChange={set('regNumber')} placeholder="MH12 AB 1234" />
                </Field>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Operating area (optional)">
                  <Input value={form.operatingArea} onChange={set('operatingArea')} placeholder="Shivajinagar, Deccan" />
                </Field>
                <Field label="Years riding (optional)">
                  <Input type="number" min={0} max={70} value={form.yearsExperience} onChange={set('yearsExperience')} placeholder="6" />
                </Field>
              </div>
              <div className="mt-1">
                <Toggle checked={form.helmetAvailable} onChange={(v) => setForm((f) => ({ ...f, helmetAvailable: v }))} label="I usually carry a spare helmet" />
              </div>
            </div>
          ) : (
            <Field label="Usual area (optional)">
              <Input value={form.homeArea} onChange={set('homeArea')} placeholder="Koregaon Park" />
            </Field>
          )}

          <Field label={role === 'rider' ? 'About you (optional)' : 'Note for riders (optional)'}>
            <Textarea rows={2} maxLength={400} value={form.bio} onChange={set('bio')} placeholder={role === 'rider' ? 'Short description customers will see on your profile.' : 'Anything riders should know before messaging.'} />
          </Field>

          <label className="flex items-start gap-2.5 text-[12px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" style={{ accentColor: 'var(--brand)' }} />
            <span>
              I agree to the <Link to="/legal/terms" className="link">terms</Link> and{' '}
              <Link to="/legal/privacy" className="link">privacy policy</Link>. I understand OpenRide does not arrange,
              price, dispatch or confirm any trip.
            </span>
          </label>
          {errors.agree && <p className="err -mt-2">{errors.agree}</p>}

          {role === 'rider' && (
            <>
              <label className="flex items-start gap-2.5 text-[12px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                <input type="checkbox" checked={licence} onChange={(e) => setLicence(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" style={{ accentColor: 'var(--brand)' }} />
                <span>
                  I am 18 or older, hold a valid driving licence for my vehicle, and my vehicle is insured and roadworthy.
                </span>
              </label>
              {errors.licence && <p className="err -mt-2">{errors.licence}</p>}
            </>
          )}

          {message && (
            <div className="rounded-xl border px-3.5 py-2.5 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 8%, transparent)', color: 'var(--danger)' }}>
              {message}
            </div>
          )}

          <Button type="submit" full size="lg" loading={busy}>
            Create {role} account
          </Button>

          <p className="text-center text-sm" style={{ color: 'var(--ink-2)' }}>
            Already registered? <Link to="/login" className="link font-medium">Sign in</Link>
          </p>
        </form>
      </div>
    </AuthLayout>
  );
}

/* ------------------------------------------------------------------ */
/* Login                                                               */
/* ------------------------------------------------------------------ */

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { me, refresh, adoptSession } = useAuth();
  const navigate = useNavigate();
  const { resolved } = useTheme();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me) {
    return <Navigate to={me.user.role === 'rider' ? '/app/rider' : me.user.role === 'customer' ? '/app/customer' : '/admin'} replace />;
  }

  const go = async (email: string, pw: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<Me & { sessionToken?: string }>('/auth/login', { identifier: email, password: pw });
      adoptSession(result);
      await refresh();
      const role = result.user.role;
      navigate(role === 'rider' ? '/app/rider' : role === 'customer' ? '/app/customer' : '/admin', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await go(identifier, password);
  };

  return (
    <AuthLayout
      side={
        <div>
          <h2 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
            Welcome back.
          </h2>
          <p className="mt-3 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            Your availability, your visibility and your conversations stay exactly where you left them.
          </p>
        </div>
      }
    >
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>Sign in</h1>
        <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-2)' }}>
          Riders and customers use the same sign-in form.
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
          <Field label="Email or mobile number">
            <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" placeholder="you@example.com" autoFocus />
          </Field>
          <Field label="Password">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="••••••••••" />
          </Field>
          {error && (
            <div role="alert" className="rounded-xl border px-3.5 py-2.5 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 8%, transparent)', color: 'var(--danger)' }}>
              {error}
            </div>
          )}
          <Button type="submit" full size="lg" loading={busy}>Sign in</Button>
        </form>

        <p className="mt-4 text-center text-sm" style={{ color: 'var(--ink-2)' }}>
          New here? <Link to="/join" className="link font-medium">Create an account</Link>
        </p>

        <div className="mt-8 rounded-2xl border p-4" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
          <p className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: 'var(--ink)' }}>
            <Icon name="spark" size={13} /> Demo accounts
          </p>
          <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            Seeded by <code className="kbd">npm run seed</code>. Their map positions are demo data and labelled as such.
          </p>
          <div className="mt-3 grid gap-2">
            {[
              { label: 'Rider', email: 'rider.demo@openride.dev', pw: 'OpenRideDemo123' },
              { label: 'Customer', email: 'customer.demo@openride.dev', pw: 'OpenRideDemo123' },
              { label: 'Moderator', email: 'admin@openride.dev', pw: 'OpenRideAdmin123' },
            ].map((d) => (
              <button
                key={d.email}
                type="button"
                onClick={() => { setIdentifier(d.email); setPassword(d.pw); go(d.email, d.pw); }}
                className="flex items-center justify-between rounded-lg border px-3 py-2 text-left text-[12px] transition-colors"
                style={{ borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--ink-2)' }}
              >
                <span className="font-semibold" style={{ color: 'var(--ink)' }}>{d.label}</span>
                <span className="font-mono text-[11px]">{d.email}</span>
                <Icon name="chevronRight" size={13} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}
