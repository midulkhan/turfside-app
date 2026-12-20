/**
 * The TurfSides legal pages, shown inside the app (src/app/legal/[page].tsx).
 * Same wording as turfsides.com/terms, /privacy, /refund-policy and /delete-account: when a page changes there, change it here too.
 * In the text, **…** is bold and [label](page) opens another page of the app.
 */
export type LegalBlock =
  { t: 'h2' | 'h3' | 'p' | 'foot'; x: string } | { t: 'li'; x: string; n?: number } | { t: 'row'; x: string; cells: [string, string][] };

export type LegalDoc = { title: string; effective: string; blocks: LegalBlock[] };

export type LegalPage = 'terms' | 'privacy' | 'refund' | 'deleteAccount';

export const LEGAL: Record<LegalPage, LegalDoc> = {
  terms: {
    title: 'Terms of Use',
    effective:
      'Effective date: December 14, 2026 · Applies to turfsides.com, partner.turfsides.com, associated subdomains, and TurfSides Mobile Apps',
    blocks: [
      {
        t: 'p',
        x: '**Quick Summary:** TurfSides is a sports-turf booking and venue-management platform operated in Bangladesh by TurfSides (Sole Proprietorship of Md. Midul Hossain, Trade License No. 26261142919001088, Dhamrai, Dhaka). Part A applies to everyone; Part B covers Players booking slots, joining Squads, and posting reviews; Part C covers Turf Owners and Staff managing venues, pricing, walk-ins, and payouts.',
      },
      { t: 'h2', x: 'Part A — General Terms (All Users)' },
      { t: 'h3', x: '1. Acceptance & Operator Information' },
      {
        t: 'p',
        x: 'These Terms of Use (“Terms”) form a binding legal agreement between you and TurfSides, a sole proprietorship of Md. Midul Hossain registered under Trade License No. 26261142919001088 (issued by 1 No. Chouhat Union Parishad, Dhamrai, Dhaka) (“TurfSides”, “we”, “us”, or “our”), located at Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh. By accessing or using https://turfsides.com/, https://partner.turfsides.com/, any associated TurfSides subdomains, or any TurfSides mobile application (collectively, the “Platform”), you agree to these Terms and our [Privacy Policy](privacy) and [Refund & Cancellation Policy](refund).',
      },
      { t: 'h3', x: '2. Eligibility & Accounts' },
      {
        t: 'li',
        x: '**Minimum Age:** Players must be at least 13 years old to create an account. Users under 18 must obtain permission from a parent or legal guardian before making online payments. Turf Owners and authorized business representatives must be at least 18 years old and legally authorized to bind the venue.',
      },
      {
        t: 'li',
        x: '**Passwordless Email OTP Sign-In:** Accounts use email-based 6-digit One-Time Passcodes (OTP) and session cookies. You are responsible for keeping your email inbox, OTP codes, and signed-in devices secure. Never share OTP codes with anyone, including staff posing as TurfSides support.',
      },
      {
        t: 'li',
        x: '**Accurate Information:** You agree to provide accurate contact information (name, email, and Bangladesh mobile number) and keep it updated. You can review and sign out active sessions anytime from your Account or Profile page.',
      },
      { t: 'h3', x: '3. Acceptable Use & Prohibited Conduct' },
      { t: 'p', x: 'You agree not to misuse the Platform. Prohibited actions include:' },
      {
        t: 'li',
        x: 'Creating fake bookings, repeatedly holding checkout slots to block availability, or manipulating slot pricing or promo codes.',
      },
      { t: 'li', x: 'Submitting fraudulent, abusive, defamatory, or non-genuine venue reviews or Squad posts.' },
      {
        t: 'li',
        x: 'Scraping, reverse-engineering, probing undocumented APIs, bypassing authentication, or interfering with Supabase Realtime or server infrastructure.',
      },
      {
        t: 'li',
        x: 'Harassing, threatening, or spamming other players or turf staff via phone numbers or WhatsApp links shared through Squads or bookings.',
      },
      { t: 'h3', x: '4. Intellectual Property & Platform Availability' },
      {
        t: 'p',
        x: 'All TurfSides software, branding, UI designs, trademarks, and databases belong to TurfSides (Md. Midul Hossain) or its licensors. By uploading venue photos, descriptions, or reviews, you grant TurfSides a non-exclusive, worldwide, royalty-free license to host, display, and distribute that content solely to operate and promote the Platform. Certain modules (such as Tournaments or mobile apps) may be offered in beta or rolled out progressively and may change or be paused without notice.',
      },
      { t: 'h3', x: '5. Limitation of Liability & Indemnity' },
      {
        t: 'p',
        x: 'To the fullest extent permitted under Bangladesh law, the Platform is provided “as is” and “as available”. TurfSides is not liable for indirect, incidental, or consequential damages, or for personal injury, property theft, weather disruptions, or facility defects occurring at any third-party sports venue. Our aggregate liability for any claim relating to a booking will not exceed the online amount paid through TurfSides for that booking. You agree to indemnify TurfSides against claims arising from your breach of these Terms or violation of applicable law.',
      },
      { t: 'h3', x: '6. Governing Law & Dispute Resolution' },
      {
        t: 'p',
        x: 'These Terms are governed by the laws of the People’s Republic of Bangladesh. Any dispute that cannot be resolved amicably via support@turfsides.com within 30 days shall be subject to the exclusive jurisdiction of the competent courts in Dhaka, Bangladesh.',
      },
      { t: 'h2', x: 'Part B — Player Terms (turfsides.com & Player App)' },
      { t: 'h3', x: '7. Slot Holds, Booking Confirmation & Payments' },
      {
        t: 'li',
        x: '**Temporary Checkout Holds:** Selecting slots and proceeding to checkout reserves those slots temporarily (currently 5 minutes) while you complete payment. A booking is NOT confirmed until payment succeeds and a Booking Code (TS-...) and QR Entry Pass are issued.',
      },
      {
        t: 'li',
        x: '**Full Payment & Part-Payment Deposits:** Depending on the venue, you may pay in full online via bKash or pay a per-slot deposit online (e.g., ৳500 per slot) and pay the remaining balance directly at the turf before kick-off. You are responsible for paying any remaining at-turf balance directly to the venue.',
      },
      {
        t: 'li',
        x: '**Pricing & Taxes:** Slot prices are set by each Turf Owner and may vary by time of day, weekday/weekend, session length, or seasonal schedules (such as Ramadan hours). All amounts are shown in Bangladeshi Taka (BDT / ৳) and Dhaka time (UTC+6).',
      },
      { t: 'h3', x: '8. Entry Pass, Venue Rules & Cancellations' },
      {
        t: 'p',
        x: 'You must present your valid QR Entry Pass or Booking Code at turf reception and follow all posted venue rules (including arrival timing, turf boots/flat trainers requirements, and facility care). Cancellations and refunds are governed by our [Refund & Cancellation Policy](refund) and the venue-specific cancellation cutoff displayed at checkout (default 24 hours before kick-off unless a venue sets a different cutoff, such as 6 hours).',
      },
      { t: 'h3', x: '9. Squads (Find Players & Opponents)' },
      {
        t: 'p',
        x: 'Squads lets players organize matches, recruit teammates, or challenge opponent teams. By hosting or joining a Squad, you acknowledge that:',
      },
      {
        t: 'li',
        x: 'Your name and phone/WhatsApp contact link may be shared with confirmed hosts or squadmates so teams can coordinate arrival and match details.',
      },
      {
        t: 'li',
        x: 'Per-player split-cost estimates shown on Squad pages are informational only; cash shares collected at the turf are strictly between players and the match host. TurfSides does not collect, guarantee, or mediate peer-to-peer split payments or teammate no-shows.',
      },
      { t: 'h3', x: '10. Verified-Play Reviews' },
      {
        t: 'p',
        x: 'Reviews may only be submitted for turfs where you have completed a verified booking. Reviews must reflect genuine firsthand experience, contain no hate speech, profanity, or personal attacks, and may be moderated or removed if they violate these Terms.',
      },
      { t: 'h2', x: 'Part C — Turf Owner / Partner Terms (partner.turfsides.com)' },
      { t: 'h3', x: '11. TurfSides’ Role as Technology Intermediary' },
      {
        t: 'p',
        x: 'TurfSides operates exclusively as an online discovery, booking, and venue-management software intermediary. TurfSides does not own, lease, manage, inspect, or control physical turf facilities. As a Turf Owner (“Partner”), you remain solely responsible for facility maintenance, floodlights, pitch safety, security, first aid, insurance, local trade licenses, municipal permits, and all bodily injury or property damage claims occurring at your venue.',
      },
      { t: 'h3', x: '12. Listings, Availability, Closures & Walk-Ins' },
      {
        t: 'li',
        x: '**Accurate Venue Data:** You must maintain accurate turf details, photos, location coordinates, hours, dynamic pricing, turf rules, and refund cutoff settings. You are responsible for honoring every confirmed online booking at the booked time and price.',
      },
      {
        t: 'li',
        x: '**Closures & Emergency Cancellations:** Use the Schedule & Closures tools promptly to block maintenance or private events. You may not cancel confirmed paid bookings arbitrarily. If an unavoidable rainout, power outage, or safety emergency prevents play, you must promptly notify players and TurfSides support so a 100% online refund can be issued.',
      },
      {
        t: 'li',
        x: '**Walk-In & CRM Data Consent:** When logging walk-in or phone bookings (customer name, phone, email) or managing customer records on /customers, you warrant that you have informed the customer and have lawful authority to record their details for booking management and QR ticketing.',
      },
      {
        t: 'li',
        x: '**Staff Accounts:** When inviting staff or cashiers via /staff, you are fully responsible for all actions taken under your venue’s staff credentials and must promptly revoke access when a staff member leaves.',
      },
      { t: 'h3', x: '13. Platform Fees, Payouts & Reserves' },
      {
        t: 'li',
        x: '**Platform & Payment Fees:** Applicable platform and payment-processing fees are disclosed clearly inside your Partner Dashboard (Overview, Money, and Payout History). TurfSides may update fee rates with advance notice through the dashboard or email.',
      },
      {
        t: 'li',
        x: '**Settlement Schedule & Verification:** Net earnings from completed online bookings are settled on the payout schedule shown in your Partner Dashboard to the verified bKash, Nagad, Rocket, or Bank account configured under /payout-account. Payouts are held automatically until a verified payout account is added and may be delayed by bank/MFS holidays, identity checks, or active refund/chargeback disputes.',
      },
      {
        t: 'li',
        x: '**Taxes & Compliance:** Partners are solely responsible for declaring and paying all applicable VAT, income tax, and local municipal taxes on venue revenue.',
      },
      { t: 'h3', x: '14. Suspension, Termination & Contact' },
      {
        t: 'p',
        x: 'We may suspend or terminate Partner or Player accounts that repeatedly fail to honor bookings, engage in payment fraud, abuse users, or violate Bangladesh law. Questions regarding these Terms may be sent to support@turfsides.com.',
      },
      {
        t: 'foot',
        x: 'TurfSides (Proprietorship of Md. Midul Hossain · Trade License No. 26261142919001088) · Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh · Effective December 14, 2026',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    effective: 'Effective date: December 14, 2026 · Privacy Contact: privacy@turfsides.com',
    blocks: [
      {
        t: 'p',
        x: '**Privacy Commitment:** TurfSides collects only the data needed to authenticate your account, lock and confirm turf bookings in real time, process bKash payments and owner payouts, and help players coordinate matches. We do NOT sell your personal data to third-party advertisers or run cross-site ad trackers.',
      },
      { t: 'h2', x: '1. Who We Are & Scope' },
      {
        t: 'p',
        x: 'This Privacy Policy explains how TurfSides, a sole proprietorship of Md. Midul Hossain registered under Trade License No. 26261142919001088 (“TurfSides”, “we”, “us”), located at Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh, collects, uses, shares, and safeguards personal information when you use https://turfsides.com/, https://partner.turfsides.com/, any associated TurfSides subdomains, and our upcoming Android and iOS mobile applications.',
      },
      { t: 'h2', x: '2. Information We Collect' },
      { t: 'p', x: 'We collect only information you provide directly or that is generated through normal use of TurfSides features:' },
      {
        t: 'row',
        x: 'Account & Authentication',
        cells: [
          [
            'Data Elements Collected',
            'Email address, 6-digit OTP verification tickets, session tokens (httpOnly ts_rt cookie), signed-in device type/OS (e.g., Web browser, Android model).',
          ],
          ['Primary Purpose', 'Passwordless login, session persistence, multi-device security & Sign out others.'],
        ],
      },
      {
        t: 'row',
        x: 'Player Profile & Bookings',
        cells: [
          [
            'Data Elements Collected',
            'Name, Bangladesh mobile number, saved turfs, booking codes (TS-...), slot dates/times, QR entry passes, verified reviews, notification feed.',
          ],
          ['Primary Purpose', 'Confirming bookings, reception QR check-in, verified-play review gating, booking history.'],
        ],
      },
      {
        t: 'row',
        x: 'Location (Optional)',
        cells: [
          ['Data Elements Collected', 'Selected area/city or approximate coordinates when sorting turfs by distance (e.g., near Dhaka).'],
          ['Primary Purpose', 'Showing nearby turfs and driving directions via Google Maps.'],
        ],
      },
      {
        t: 'row',
        x: 'Squads & Match Coordination',
        cells: [
          [
            'Data Elements Collected',
            'Team/squad names, match notes, spots joined, and phone/WhatsApp links (tel: / wa.me) for hosts and confirmed squadmates.',
          ],
          ['Primary Purpose', 'Enabling players and hosts to coordinate live matches and arrival times.'],
        ],
      },
      {
        t: 'row',
        x: 'Turf Owner & Partner Data',
        cells: [
          [
            'Data Elements Collected',
            'Owner full name, email, mobile number, venue address/photos/GPS coordinates, pricing rules, staff names/emails, payout details (bKash/Nagad/Rocket/Bank name & number), walk-in customer Name/Phone/Email.',
          ],
          ['Primary Purpose', 'Publishing turf listings, managing walk-ins/CRM, staff permissions, and disbursing owner payouts.'],
        ],
      },
      {
        t: 'row',
        x: 'Payments & Refunds',
        cells: [
          [
            'Data Elements Collected',
            'bKash transaction IDs, booking totals, deposits paid online, remaining at-turf balances, refund statuses. (We NEVER see or store your bKash PIN or bank password.)',
          ],
          ['Primary Purpose', 'Processing payments, issuing refunds, preventing fraud, and financial/tax reconciliation.'],
        ],
      },
      { t: 'h2', x: '3. How We Use Your Information' },
      {
        t: 'li',
        x: '**Service Delivery:** Create and verify OTP logins, hold slots in real time to prevent double-bookings, issue QR entry passes, display booking schedules, and manage Turf Owner payouts.',
      },
      {
        t: 'li',
        x: '**Transactional Communications:** Send essential OTP codes, booking confirmation tickets, cancellation/refund updates, and in-app booking notifications. We do not send unsolicited third-party promotional spam.',
      },
      {
        t: 'li',
        x: '**Safety, Fraud Prevention & Legal Compliance:** Prevent automated abuse or rate-limit violations, resolve payment/rainout disputes, and satisfy Bangladesh accounting, tax, and regulatory obligations.',
      },
      { t: 'h2', x: '4. Cookies & Local Browser Storage' },
      {
        t: 'p',
        x: 'TurfSides uses strictly essential cookies and browser storage only—we do not deploy third-party advertising pixels or cross-site tracking cookies:',
      },
      {
        t: 'li',
        x: '**Authentication Cookie (ts_rt):** An httpOnly, secure refresh token cookie keeping you signed in safely across page reloads.',
      },
      {
        t: 'li',
        x: '**Interface Preferences:** A first-party cookie (ts_theme) for your chosen Color Theme (Light, Dark, or System), and browser storage for in-progress slot selections prior to checkout and an anonymous install ID that helps protect TurfSides against automated abuse.',
      },
      { t: 'h2', x: '5. How We Share Information' },
      { t: 'p', x: 'We never sell your personal information. We share data strictly as necessary to operate TurfSides:' },
      {
        t: 'row',
        x: 'Turf Owners (Booked Venues)',
        cells: [
          [
            'What Is Shared',
            'Player name, mobile number, booking code, slot time, and online payment status (only for bookings at their turf).',
          ],
          [
            'Why It Is Shared',
            'So reception/ground staff can check you in, collect any remaining at-turf balance, or contact you for rainouts. (Owner internal closure notes are NEVER shared with players.)',
          ],
        ],
      },
      {
        t: 'row',
        x: 'Squad Hosts & Confirmed Players',
        cells: [
          ['What Is Shared', 'Player name and Call/WhatsApp contact link when you host or join a Squad match.'],
          ['Why It Is Shared', 'Peer-to-peer match coordination between confirmed players.'],
        ],
      },
      {
        t: 'row',
        x: 'Supabase (Cloud Infrastructure)',
        cells: [
          ['What Is Shared', 'Application database, authentication records, and real-time slot synchronization channels.'],
          ['Why It Is Shared', 'Secure hosting and instant live hold/availability updates across Player and Manager apps.'],
        ],
      },
      {
        t: 'row',
        x: 'bKash & MFS/Bank Payout Partners',
        cells: [
          ['What Is Shared', 'Payment session amount, order reference, refund instruction, and Partner payout account details.'],
          ['Why It Is Shared', 'Completing player payments, bKash refunds, and owner settlements (bKash, Nagad, Rocket, Bank).'],
        ],
      },
      {
        t: 'row',
        x: 'Google Maps',
        cells: [
          ['What Is Shared', 'Venue coordinates and public address links when you click Directions or pin a venue.'],
          ['Why It Is Shared', 'Displaying map locations and opening navigation directions.'],
        ],
      },
      {
        t: 'row',
        x: 'Transactional Email Provider',
        cells: [
          ['What Is Shared', 'Email address, 6-digit OTP codes, and booking ticket confirmations.'],
          ['Why It Is Shared', 'Delivering sign-in codes and emailed QR tickets.'],
        ],
      },
      {
        t: 'row',
        x: 'Legal Authorities',
        cells: [
          ['What Is Shared', 'Relevant account or transaction records only if required by a lawful court order or Bangladesh statute.'],
          ['Why It Is Shared', 'Complying with applicable legal obligations and preventing fraud.'],
        ],
      },
      { t: 'h2', x: '6. Data Retention & Account Deletion' },
      {
        t: 'p',
        x: 'We keep your account data while your account remains active. You may request permanent deletion of your account at any time via our [Account Deletion page](deleteAccount) or by emailing privacy@turfsides.com. Verified deletion requests are completed within 30 days. Certain booking, payment, refund, and payout ledger records are retained in anonymized or restricted form for up to 7 years solely where required for Bangladesh tax, accounting, fraud prevention, or dispute resolution.',
      },
      { t: 'h2', x: '7. Children’s Privacy' },
      {
        t: 'p',
        x: 'TurfSides is not directed to children under 13, and we do not knowingly collect personal data from anyone under 13. Users aged 13–17 may use Player features only with parent or guardian oversight for online payments. Turf Owner accounts require users to be 18+. If you believe a child under 13 has provided personal data to us, contact privacy@turfsides.com immediately and we will promptly delete it.',
      },
      { t: 'h2', x: '8. Security & Your Privacy Rights' },
      {
        t: 'p',
        x: 'We protect data using HTTPS/TLS encryption in transit, httpOnly session cookies, OTP-gated login and payout-account updates, and access controls separating owner internal notes from player-facing APIs. Subject to applicable law, you have the right to:',
      },
      { t: 'li', x: 'Access a copy of the personal data we hold about you and view/revoke active signed-in devices.' },
      { t: 'li', x: 'Correct inaccurate profile information (name, email, or phone number).' },
      {
        t: 'li',
        x: 'Request deletion of your account or specific optional data (such as saved turfs or location permissions) via [/delete-account](deleteAccount) or privacy@turfsides.com.',
      },
      { t: 'h2', x: '9. Updates & Privacy Contact' },
      {
        t: 'p',
        x: 'We may update this Privacy Policy as TurfSides launches new features (including Android/iOS apps). Material changes will be reflected by updating the Effective Date above and notifying active users where appropriate. Contact our Privacy Team at privacy@turfsides.com or Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh.',
      },
      {
        t: 'foot',
        x: 'TurfSides (Proprietorship of Md. Midul Hossain · Trade License No. 26261142919001088) · Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh · Effective December 14, 2026',
      },
    ],
  },
  refund: {
    title: 'Refund & Cancellation Policy',
    effective: 'Effective date: December 14, 2026 · Support Contact: support@turfsides.com',
    blocks: [
      {
        t: 'p',
        x: '**Core Rule in One Sentence:** Every turf clearly displays its cancellation cutoff window at checkout (default 24 hours before kick-off if not customized; e.g., 6 hours on venues offering shorter notice). Cancel online before that cutoff—or if the turf cancels for rainout/maintenance—and 100% of what you paid online is refunded to your original bKash account within 3–7 business days.',
      },
      { t: 'h2', x: '1. Cancellation & Refund Summary Matrix' },
      { t: 'p', x: 'The table below summarizes how refunds apply across every booking scenario on TurfSides:' },
      {
        t: 'row',
        x: 'Player cancels BEFORE venue cutoff (e.g., ≥24h default or ≥6h if venue-configured)',
        cells: [
          ['Online Amount Paid (bKash)', '100% Full Refund (full payment or ৳500/slot deposit)'],
          ['At-Turf Balance / Cash', 'No charge (not due)'],
          ['Processing Time', '3–7 business days to original bKash'],
        ],
      },
      {
        t: 'row',
        x: 'Player cancels AFTER venue cutoff or No-Show',
        cells: [
          ['Online Amount Paid (bKash)', 'Non-refundable unless Turf Owner explicitly approves a reschedule or exception'],
          ['At-Turf Balance / Cash', 'Per venue’s local policy'],
          ['Processing Time', 'N/A (unless exception granted)'],
        ],
      },
      {
        t: 'row',
        x: 'Turf cancels (Rainout, waterlogged pitch, floodlight/power failure, maintenance, double-book)',
        cells: [
          ['Online Amount Paid (bKash)', '100% Full Refund of online payment'],
          ['At-Turf Balance / Cash', 'No charge; any cash already paid at turf refunded by venue'],
          ['Processing Time', '3–7 business days to original bKash'],
        ],
      },
      {
        t: 'row',
        x: 'Walk-In / Phone Booking logged directly at the turf',
        cells: [
          ['Online Amount Paid (bKash)', 'Not paid via TurfSides online checkout'],
          ['At-Turf Balance / Cash', 'Governed directly by the turf’s counter policy'],
          ['Processing Time', 'Settled directly with Turf Owner'],
        ],
      },
      { t: 'h2', x: '2. Venue-Specific Cancellation Cutoffs' },
      {
        t: 'p',
        x: 'Each Turf Owner configures their venue’s cancellation cutoff window, which is displayed transparently on the turf detail page and again in your checkout summary before you pay. If a venue has not configured a custom window, TurfSides’ platform default cutoff of 24 hours before kick-off applies. The cutoff shown on your booking confirmation email and ticket is the binding cutoff for that booking.',
      },
      { t: 'h2', x: '3. How Online bKash Refunds Work' },
      {
        t: 'li',
        x: '**Original Payment Method Only:** Approved refunds for online payments (both full payments and part-payment deposits) are issued exclusively back to the original bKash account used at checkout. TurfSides does not disburse online refunds in cash.',
      },
      {
        t: 'li',
        x: '**Processing Timeline:** Once a cancellation is approved or verified, TurfSides initiates the refund promptly. Depending on bKash gateway settlement cycles and bank/public holidays in Bangladesh, please allow 3–7 business days for funds to reflect in your bKash balance.',
      },
      {
        t: 'li',
        x: '**Checkout Holds (No Charge):** If you cancel or abandon a 5-minute checkout hold before completing bKash authorization, no money is captured and the slots release immediately.',
      },
      { t: 'h2', x: '4. Weather, Rainouts & Venue-Initiated Cancellations' },
      {
        t: 'p',
        x: 'Bangladesh monsoon rain, waterlogged fields, sudden power failures, or emergency maintenance can occasionally make a pitch unplayable. If a Turf Owner cancels your confirmed slot—or if severe weather makes play unsafe and the venue closes the pitch—you are entitled to a 100% refund of the amount you paid online.',
      },
      {
        t: 'p',
        x: 'If a venue is unplayable upon arrival and the owner has not triggered cancellation in the system, email support@turfsides.com within 24 hours of your scheduled kick-off time with your Booking Code (TS-...) and any confirmation message or photo from the venue so our team can verify and process your refund.',
      },
      { t: 'h2', x: '5. Late Arrivals, Rescheduling & Squad Split Costs' },
      {
        t: 'li',
        x: '**Late Arrivals & No-Shows:** Sessions end strictly at the scheduled slot end time so the next booking is not delayed. Arriving late or failing to show up does not qualify for a partial or full refund.',
      },
      {
        t: 'li',
        x: '**Rescheduling:** Some venues allow a one-time reschedule instead of cancellation (if stated in their checkout policy). Contact the turf directly using the phone number on your booking or email support@turfsides.com prior to kick-off.',
      },
      {
        t: 'li',
        x: '**Squads Split-Cost Shares:** Cash contributions exchanged privately between players and a Squad host at the turf are outside TurfSides’ payment system and must be settled directly among teammates.',
      },
      { t: 'h2', x: '6. How to Request a Refund or Dispute Assistance' },
      {
        t: 'p',
        x: 'If your eligible refund does not arrive within 7 business days, or if you need assistance with a rainout or venue cancellation, email support@turfsides.com with:',
      },
      { t: 'li', x: '**Booking Code:** Your TurfSides booking reference (e.g., TS-261204-4959).', n: 1 },
      { t: 'li', x: '**Venue & Slot Details:** Turf name, booking date, and kick-off time.', n: 2 },
      { t: 'li', x: '**Payment Proof:** Your bKash transaction ID (TrxID) and the mobile number used to pay.', n: 3 },
      { t: 'li', x: '**Reason:** Brief note explaining the cancellation or rainout issue.', n: 4 },
      {
        t: 'foot',
        x: 'TurfSides (Proprietorship of Md. Midul Hossain · Trade License No. 26261142919001088) · Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh · Effective December 14, 2026',
      },
    ],
  },
  deleteAccount: {
    title: 'Account Deletion & Data Request',
    effective:
      'Effective date: December 14, 2026 · Applies to TurfSides Web (turfsides.com, partner.turfsides.com) & Mobile Apps · Contact: privacy@turfsides.com',
    blocks: [
      {
        t: 'p',
        x: '**Before You Delete:** Account deletion is permanent and cannot be undone. Please complete or cancel any upcoming paid turf bookings before submitting a deletion request. Turf Owners with pending payouts or active upcoming player bookings must settle those obligations first (or contact support@turfsides.com for final settlement).',
      },
      { t: 'h2', x: '1. How to Request Permanent Account Deletion' },
      {
        t: 'p',
        x: 'You can permanently delete your TurfSides account—whether you use the web app or the TurfSides Android/iOS mobile app—using either method below:',
      },
      { t: 'h3', x: 'Option A — Request via Email / Web (Available Now)' },
      { t: 'li', x: '**Send an Email:** Email privacy@turfsides.com from the email address registered to your TurfSides account.', n: 1 },
      { t: 'li', x: '**Use This Subject Line:** “Account Deletion Request — TurfSides”', n: 2 },
      {
        t: 'li',
        x: '**Include Required Details:** Provide your registered email address, registered Bangladesh mobile number, and specify whether you want to delete a Player account, a Turf Owner account, or both.',
        n: 3,
      },
      {
        t: 'li',
        x: '**Verify Ownership:** For your security, our Privacy Team will verify ownership via your registered email (or a 6-digit Email OTP check) before executing permanent erasure.',
        n: 4,
      },
      { t: 'h3', x: 'Option B — In-App Account Deletion (Mobile App)' },
      {
        t: 'p',
        x: 'When using the TurfSides mobile app, open **Profile → Security → Delete account**, confirm your identity via Email OTP, and submit your deletion request directly in-app.',
      },
      { t: 'h2', x: '2. Processing Timeline' },
      {
        t: 'p',
        x: 'Once we verify your identity and confirm there are no unresolved disputes or pending owner payouts, we permanently process your deletion request within 30 days (standard Player accounts are typically completed within 7–14 days). You will receive a final confirmation email once deletion is complete.',
      },
      { t: 'h2', x: '3. What Data Is Deleted vs. Retained' },
      {
        t: 'p',
        x: 'In compliance with Google Play Data Safety guidelines and Bangladesh legal/accounting obligations, the table below specifies exactly which data is permanently erased and which restricted records must be retained:',
      },
      {
        t: 'row',
        x: 'Account profile (name, email, phone number, profile photo)',
        cells: [
          ['Action Taken', 'Permanently Deleted'],
          ['Retention Period & Reason', 'Erased within 30 days of verification.'],
        ],
      },
      {
        t: 'row',
        x: 'Saved turfs, notification inbox & color theme preferences',
        cells: [
          ['Action Taken', 'Permanently Deleted'],
          ['Retention Period & Reason', 'Erased within 30 days of verification.'],
        ],
      },
      {
        t: 'row',
        x: 'Active sessions, OTP tokens & signed-in device records (ts_rt)',
        cells: [
          ['Action Taken', 'Immediately Revoked & Deleted'],
          ['Retention Period & Reason', 'All web and Android/iOS devices signed out immediately upon processing.'],
        ],
      },
      {
        t: 'row',
        x: 'Upcoming / draft Squad posts & join records',
        cells: [
          ['Action Taken', 'Permanently Deleted'],
          ['Retention Period & Reason', 'Removed within 30 days.'],
        ],
      },
      {
        t: 'row',
        x: 'Completed booking, bKash payment, refund & owner payout ledgers',
        cells: [
          ['Action Taken', 'Anonymized / Restricted Retention'],
          [
            'Retention Period & Reason',
            'Retained up to 7 years (stripped of active account login/profile links) solely for Bangladesh tax, financial audit, chargeback, and dispute compliance.',
          ],
        ],
      },
      {
        t: 'row',
        x: 'Published turf reviews',
        cells: [
          ['Action Taken', 'Deleted or Anonymized'],
          ['Retention Period & Reason', 'Removed or converted to ‘Deleted Player’ per your request within 30 days.'],
        ],
      },
      { t: 'h2', x: '4. Partial Data Deletion (Without Closing Your Account)' },
      {
        t: 'p',
        x: 'If you prefer to keep your TurfSides account active while removing specific data, you do not need to delete your entire account. You can:',
      },
      {
        t: 'li',
        x: 'Unsave turfs directly on /saved or sign out all other devices directly on /account (Players) or /profile (Turf Owners).',
      },
      { t: 'li', x: 'Revoke browser or mobile location permissions in your device settings at any time.' },
      {
        t: 'li',
        x: 'Email privacy@turfsides.com to request removal of a specific review, outdated phone number, or walk-in CRM record without closing your account.',
      },
      { t: 'h2', x: '5. Need Help?' },
      {
        t: 'p',
        x: 'For privacy or data deletion questions, contact privacy@turfsides.com. For active booking cancellations, rainouts, or final owner payout settlements prior to deletion, contact support@turfsides.com.',
      },
      {
        t: 'foot',
        x: 'TurfSides (Proprietorship of Md. Midul Hossain · Trade License No. 26261142919001088) · Rajapur, Ward No. 4, P.O. Rajapur, Dhamrai, Dhaka, Bangladesh · Effective December 14, 2026',
      },
    ],
  },
};
