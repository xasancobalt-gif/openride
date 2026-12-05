import React from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/icons';
import { Icon } from '../components/icons';
import { useDocumentTitle } from '../components/AppShell';

function LegalLayout({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  useDocumentTitle(title);
  return (
    <div className="min-h-full" style={{ background: 'var(--bg)' }}>
      <header className="border-b" style={{ borderColor: 'var(--border)' }}>
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <Link to="/"><Logo size={24} /></Link>
          <nav className="flex gap-4 text-xs" style={{ color: 'var(--ink-3)' }}>
            <Link to="/legal/terms" className="hover:underline">Terms</Link>
            <Link to="/legal/privacy" className="hover:underline">Privacy</Link>
            <Link to="/legal/safety" className="hover:underline">Safety</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>OpenRide · legal</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{title}</h1>
        <p className="mt-1 text-xs" style={{ color: 'var(--ink-3)' }}>Last updated {updated}</p>

        <div className="mt-5 rounded-xl border px-4 py-3 text-[12px] leading-relaxed" style={{ borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)', background: 'color-mix(in srgb, var(--warn) 8%, transparent)', color: 'var(--ink-2)' }}>
          <strong style={{ color: 'var(--ink)' }}>Template notice.</strong> This document is a starting point for
          self-hosted deployments. An operator running OpenRide in India must have it reviewed by a qualified lawyer and
          adapt it to their entity, jurisdiction and grievance-officer details before going live.
        </div>

        <article className="legal mt-8 space-y-5 text-[13.5px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
          {children}
        </article>

        <footer className="mt-12 border-t pt-6 text-[11px]" style={{ borderColor: 'var(--border)', color: 'var(--ink-3)' }}>
          <Link to="/" className="link">Back to OpenRide</Link>
        </footer>
      </main>
    </div>
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-8 text-[15px] font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{children}</h2>;
}

export function TermsPage() {
  return (
    <LegalLayout title="Terms of use" updated="December 2026">
      <p>
        These terms govern your use of OpenRide, an open-source software application that helps two-wheeler riders and
        people nearby discover each other and communicate. By creating an account you agree to them.
      </p>

      <H>1. What OpenRide is — and what it is not</H>
      <p>
        OpenRide is a <strong>discovery and communication tool</strong>. It lets riders publish an availability status and
        an approximate position, and lets signed-in users start a conversation. It is <strong>not</strong> a transport
        service provider, ride-hailing company, aggregator, booking platform, payment intermediary or fare adviser.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>OpenRide does not arrange, dispatch, assign, accept, confirm, cancel or complete any trip.</li>
        <li>OpenRide does not calculate, suggest or control any price, fare, contribution or payment.</li>
        <li>OpenRide does not collect commission, operate a wallet, or process payments of any kind.</li>
        <li>Any arrangement between users is made directly, independently and at their own risk.</li>
      </ul>

      <H>2. Eligibility and accounts</H>
      <p>
        You must be at least 18 years old to create an account. Riders must hold a valid driving licence for the class of
        vehicle they register, and must keep the vehicle roadworthy, registered, insured and compliant with applicable
        law. You are responsible for the accuracy of your details and for keeping your password confidential.
      </p>

      <H>3. Permitted vehicles</H>
      <p>
        Only two-wheelers are permitted: motorcycles, scooters, mopeds and electric two-wheelers. Cars, taxis,
        auto-rickshaws, vans and any other four-wheeled or passenger-commercial vehicle may not be registered or
        represented on OpenRide.
      </p>

      <H>4. Acceptable use</H>
      <p>You agree not to:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>harass, threaten, stalk, discriminate against or defraud other users;</li>
        <li>use the platform to advertise, spam or promote unrelated commercial services;</li>
        <li>impersonate anyone, or publish false vehicle, identity or identity-verification information;</li>
        <li>collect, scrape or redistribute other users' data, including locations;</li>
        <li>attempt to access another user's account, session or precise location without consent;</li>
        <li>use the platform where doing so would breach local transport, licensing or permit requirements.</li>
      </ul>

      <H>5. Location and availability</H>
      <p>
        Riders decide when they are visible. Going offline deletes the stored coordinates. Precise positions are available
        to signed-in users only, and are never public. Approximate mode rounds positions. Customers' coordinates are used
        only to answer search queries and are not stored. See the <Link to="/legal/privacy" className="link">privacy policy</Link>.
      </p>

      <H>6. Safety, risk and no guarantee</H>
      <p>
        OpenRide does not verify identity documents, licences, insurance or vehicle condition. Profiles may be
        self-declared. You are solely responsible for your own safety decisions, including whether to meet anyone, whether
        to ride, whether to carry a pillion, and what to agree. Always prioritise the law, helmet use and traffic rules.
      </p>

      <H>7. Moderation</H>
      <p>
        Moderators may review reports, remove content, and suspend accounts that breach these terms. Moderation cannot see
        your coordinates, cannot change your availability and cannot make you appear online. Suspensions are logged.
      </p>

      <H>8. Liability</H>
      <p>
        To the maximum extent permitted by law, OpenRide's contributors and operators are not liable for indirect or
        consequential loss, for the conduct of users, or for arrangements made between users. The software is provided
        “as is”, without warranties, under the AGPL-3.0 licence.
      </p>

      <H>9. Termination and deletion</H>
      <p>
        You may delete your account at any time from Settings → Account. Deletion stops location sharing immediately,
        anonymises your profile and revokes all sessions. We may suspend or terminate accounts that breach these terms.
      </p>

      <H>10. Governing law</H>
      <p>
        These terms are governed by the laws of India. Courts in Pune, Maharashtra have exclusive jurisdiction, unless a
        self-hosted operator specifies otherwise in its own published terms.
      </p>

      <H>11. Changes</H>
      <p>Material changes will be announced in-app before they take effect. Continued use after that constitutes acceptance.</p>
    </LegalLayout>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy policy" updated="December 2026">
      <p>
        OpenRide is built to need as little data as possible. This policy explains exactly what is stored, for how long,
        and who can see it. It is written to align with the Digital Personal Data Protection Act, 2023 (India) and
        general good practice for self-hosted deployments.
      </p>

      <H>Data we collect</H>
      <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border)' }}>
        <table className="w-full text-left text-[12.5px]">
          <thead style={{ background: 'var(--surface-2)', color: 'var(--ink-3)' }}>
            <tr><th className="px-3 py-2">Data</th><th className="px-3 py-2">Why</th><th className="px-3 py-2">Kept</th></tr>
          </thead>
          <tbody>
            {[
              ['Name, email/mobile, password hash', 'To create and secure your account', 'Until you delete it'],
              ['Profile photo, vehicle details', 'To show a useful profile to the other role', 'Until you delete it'],
              ['Current rider position', 'To display you on the map while online', 'Overwritten every heartbeat; deleted on pause/offline'],
              ['Conversations', 'So both parties keep a history', 'Until one side deletes their account'],
              ['Preferences, blocks, reports', 'To respect your choices and safety', 'Until you delete them/it'],
              ['Session records (hashed token, device, hashed IP)', 'To keep you signed in securely', 'Session lifetime (30 days default)'],
            ].map((row) => (
              <tr key={row[0]} className="border-t" style={{ borderColor: 'var(--border)' }}>
                <td className="px-3 py-2" style={{ color: 'var(--ink)' }}>{row[0]}</td>
                <td className="px-3 py-2">{row[1]}</td>
                <td className="px-3 py-2">{row[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <H>What we deliberately do not collect</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>No location history, motion trails or trip logs.</li>
        <li>No customer coordinates at rest — they are used for the search request and discarded.</li>
        <li>No advertising identifiers, no third-party analytics, no cross-site trackers.</li>
        <li>No payment data — there is no payment system at all.</li>
      </ul>

      <H>Who can see what</H>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Riders' positions:</strong> signed-in customers, subject to the rider's visibility setting (precise, approximate or hidden). Never public, never to anonymous visitors.</li>
        <li><strong>Customers' positions:</strong> nobody. Not riders, not moderators, not other customers.</li>
        <li><strong>Moderators:</strong> account details and reports only. The moderation interface has no access to coordinates.</li>
        <li><strong>Conversations:</strong> only the two participants.</li>
      </ul>

      <H>Automatic expiry</H>
      <p>
        A rider's position expires if their device stops reporting: discovery ignores presence older than 90 seconds by
        default, and a hard ceiling of 5 minutes applies regardless. Pausing or going offline wipes coordinates
        immediately rather than merely hiding them.
      </p>

      <H>Cookies and storage</H>
      <p>
        One first-party, HTTP-only session cookie keeps you signed in (SameSite=Lax; Secure over HTTPS). Your theme choice
        and the last search position are kept in <span className="kbd">localStorage</span>/<span className="kbd">sessionStorage</span> in
        your browser only. No third-party cookies are used.
      </p>

      <H>Third-party services</H>
      <p>
        The default map is a bundled OpenStreetMap extract served from the same origin, so no third party sees your
        requests. If an operator enables live OSM raster tiles, those tile requests go to the OpenStreetMap Foundation's
        tile servers and are subject to their policy; the app shows which basemap is in use. No other external services
        are required.
      </p>

      <H>Your rights</H>
      <p>
        You can view and correct your data in Settings, export it via the API, delete your account at any time, withdraw
        consent for location sharing by going offline, and lodge a complaint with the operator's grievance officer (or the
        Data Protection Board of India). Deletion is immediate for location and profile data; messages remain visible to
        the other participant as “Deleted user”.
      </p>

      <H>Security</H>
      <p>
        Passwords are hashed with scrypt; session tokens are stored only as SHA-256 digests; all state-changing requests
        are origin-checked and JSON-only; access control is enforced server-side on every request. See the repository's
        SECURITY.md for how to report a vulnerability.
      </p>

      <H>Children</H>
      <p>OpenRide is strictly for adults aged 18 and over. We do not knowingly create accounts for minors.</p>
    </LegalLayout>
  );
}

export function SafetyPage() {
  return (
    <LegalLayout title="Safety, privacy & regulation" updated="December 2026">
      <p>
        OpenRide is a connection tool. That means most safety decisions belong to the people using it — but the software
        is designed to make the safe choice the easy one.
      </p>

      <H>How the platform protects you</H>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Consent-based visibility.</strong> Riders appear only while they choose to be online.</li>
        <li><strong>Expiring presence.</strong> Positions go stale and disappear automatically; offline wipes them.</li>
        <li><strong>Approximate mode.</strong> Riders can round their position to roughly 400 m, or hide it entirely.</li>
        <li><strong>Contact controls.</strong> Riders choose who may start a conversation: everyone, nearby only, saved connections, or nobody.</li>
        <li><strong>Blocking and reporting.</strong> Blocking is immediate and two-way; reports go to a human moderation queue with an audit trail.</li>
        <li><strong>Moderation limits.</strong> Moderators cannot see coordinates, cannot force a rider online, and cannot obtain data the rider has not shared.</li>
        <li><strong>Message requests.</strong> A first message can wait for your approval instead of landing in your inbox; you can decline without explanation.</li>
      </ul>

      <H>Emergency help (SOS)</H>
      <p>
        The SOS button is on every screen. It starts a five-second countdown you can cancel, then tells the trusted contacts
        you chose, with your latest position if you allowed it, and shows you whether each message actually left the server.
      </p>
      <p>
        <strong>OpenRide does not call the police, an ambulance or any emergency service.</strong> Nothing in this software can
        dispatch help. If you are in danger, dial your local emergency number — the SOS sheet offers a direct call link to it.
        If no messaging provider is configured on this instance, your contacts are <em>not</em> reached and the app tells you so
        rather than implying they were.
      </p>
      <p>
        Safety check-ins work differently: you confirm you are fine at intervals you choose. If you miss a window, your chosen
        contacts get one factual note. <strong>A missed check-in is not proof of an emergency</strong>, and it never raises an SOS.
      </p>

      <H>What verification badges mean — and do not mean</H>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Contact verified</strong> — a person can receive a code at that email address or mobile number.</li>
        <li><strong>Identity reviewed</strong> — a moderator reviewed a masked reference to a document (the last four characters only; we never store a document, a photo or a full number). It is re-checked after a validity period.</li>
        <li><strong>WomenConnect eligible</strong> — a person asked, privately, to be reviewed for that discovery category, and a human approved the request. The reason is never shown to anyone else.</li>
      </ul>
      <p>
        None of these is a criminal-record check, a background screening or a prediction of behaviour. <strong>Verification is not
        a safety guarantee</strong>, and no badge should be read as one. Every negative verification decision can be appealed, and
        every decision carries a written reason.
      </p>

      <H>WomenConnect</H>
      <p>
        WomenConnect is an optional filter. Customers can ask to see only riders who chose to be visible in it and whose
        eligibility was reviewed. If nobody eligible is nearby, the app says so plainly and does not substitute other riders —
        showing everyone is always a separate, explicit choice.
      </p>
      <p>
        OpenRide never infers anyone's gender from a name, photo, voice or model. Participation is voluntary, can be paused at
        any time, and is independent of whether a rider is online.
      </p>

      <H>Your responsibilities</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>Wear a helmet and follow traffic rules. Never carry more passengers than your vehicle is legally permitted to carry.</li>
        <li>Hold a valid licence, registration and insurance. Do not ride if you are unwell, tired or under the influence.</li>
        <li>Meet in public places, tell someone where you are going, and trust your instincts about a conversation.</li>
        <li>Never share OTPs, UPI PINs, card details or passwords — OpenRide will never ask for them.</li>
        <li>Report harassment, fake profiles or unsafe behaviour. Blocking alone is not a report.</li>
      </ul>

      <H>Regulatory context in India and Maharashtra</H>
      <p>
        Two-wheeler use on public roads is governed by the Motor Vehicles Act, 1988, the Central Motor Vehicles Rules,
        1989 and the Maharashtra Motor Vehicles Rules, 1989, together with state and municipal rules. Carrying passengers
        for hire generally requires a transport (commercial) permit and compliance with the Motor Vehicle Aggregator
        Guidelines, 2020 where they apply.
      </p>
      <p>
        <strong>OpenRide does not claim, and must not be presented as, an exemption from any of those requirements.</strong>
        The software simply does not arrange or price anything: it provides discovery and messaging, and never dispatches,
        assigns, books, confirms or charges. Whether and how a person may lawfully carry a pillion rider, and on what
        terms, remains a question of law and of their own compliance obligations.
      </p>
      <p>
        Operators deploying OpenRide should obtain independent legal advice for their jurisdiction, publish their own
        terms and grievance-officer details, and consider local requirements such as the IT Act, 2000 and the IT
        (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021.
      </p>

      <H>What OpenRide will never add</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>Commission, surge pricing, fare estimation or payments.</li>
        <li>Booking, dispatch, acceptance or trip confirmation flows.</li>
        <li>Four-wheeler listings, or any commercial passenger-transport marketplace.</li>
        <li>Background location tracking of any user, ever.</li>
      </ul>

      <H>Reporting a safety issue</H>
      <p>
        Use the in-app report action (profile or chat → Safety) or email the operator's published grievance address. In an
        emergency, contact local emergency services first — OpenRide has no emergency dispatch capability.
      </p>
      <p>
        Anyone can report anyone — harassment, threats, fraud, impersonation, inappropriate messages, discrimination, misuse of
        location, or a report they believe is false or malicious. You get a case reference, you can attach evidence, and you can
        follow the outcome. Reporting someone <strong>never</strong> suspends them on its own: a person reads the case, the person
        reported is given a chance to answer, and any restriction is written down, time-limited and appealable. Your identity is
        not disclosed to the person you report.
      </p>

      <div className="rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
        <p className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
          <Icon name="shield" size={15} /> Moderator rules of conduct
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px]">
          <li>Review reports on their merits; record a note for every outcome.</li>
          <li>Never request, infer or attempt to obtain a user's precise location.</li>
          <li>Never change availability status — it belongs to the rider alone.</li>
          <li>Suspend only for breaches of the terms, and state the reason shown to the user.</li>
          <li>Never decide a case on the basis of gender, verification level or who reported whom.</li>
          <li>Give the person reported a chance to respond before a sanction, except where urgent protection is needed.</li>
          <li>Record the reasoning for every decision — it is shown to both parties and is appealable.</li>
        </ul>
      </div>
    </LegalLayout>
  );
}
