/**
 * The care plan as a PDF (react-pdf, https://react-pdf.org), drawn in the browser: nothing is
 * sent anywhere. Loaded only when the person asks for the PDF (see download-plan-pdf.ts), so the
 * renderer is not in the page's first load.
 *
 * Every value is the 211 record's own text: the full record when it was fetched, else what the
 * search sent. Fonts are PDF's built-in Helvetica: no font file to fetch.
 */
import type { CarePlan, PlanNeed, Resource } from '@care-plan/ui-types';
import { Document, Link, Page, StyleSheet, Text, View } from '@react-pdf/renderer';

import { detailsOf, hoursLines, phoneLabel, phoneText, plain, shortDate } from '@/lib/details';
import { URGENCY_LABELS, splitNeeds } from '@/lib/plan';

/** --brand (hsl 214 84% 36%) and the page's slate greys. */
const BRAND = '#0F51A9';
const INK = '#0F172A';
const MUTED = '#64748B';
const SOFT = '#334155';
const LINE = '#E2E8F0';
const TINT = '#EEF4FC';

const URGENCY_TONE: Record<string, { bg: string; fg: string }> = {
  'U-0': { bg: '#FEF2F2', fg: '#B91C1C' },
  'U-1': { bg: '#FFF7ED', fg: '#9A3412' },
  'U-2': { bg: '#FFFBEB', fg: '#92400E' },
};

const s = StyleSheet.create({
  // No lineHeight here: a page lineHeight drops the render-prop page number (react-pdf 4.3), so
  // the text styles that wrap carry it themselves.
  page: { paddingTop: 44, paddingBottom: 64, paddingHorizontal: 44, fontFamily: 'Helvetica', fontSize: 10, color: INK },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: BRAND },
  title: { fontFamily: 'Helvetica-Bold', fontSize: 22, color: INK },
  kicker: { fontSize: 8, letterSpacing: 1.2, color: BRAND, fontFamily: 'Helvetica-Bold', marginBottom: 2 },
  date: { fontSize: 9, color: MUTED },
  handoff: { marginTop: 14, padding: 10, borderRadius: 6, backgroundColor: TINT, flexDirection: 'row', alignItems: 'center' },
  handoffCode: { fontFamily: 'Helvetica-Bold', fontSize: 14, color: BRAND, marginRight: 10, letterSpacing: 1 },
  handoffText: { lineHeight: 1.4, flex: 1, fontSize: 9, color: SOFT },
  h2: { fontFamily: 'Helvetica-Bold', fontSize: 13, marginTop: 20, marginBottom: 8, color: INK },
  quote: { lineHeight: 1.4, fontSize: 11, color: INK, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: BRAND, marginBottom: 3 },
  more: { lineHeight: 1.4, fontSize: 10, color: SOFT, paddingLeft: 12, marginBottom: 2 },
  needHead: { flexDirection: 'row', alignItems: 'center', marginTop: 18, marginBottom: 8 },
  needTitle: { fontFamily: 'Helvetica-Bold', fontSize: 14, color: INK, marginRight: 8 },
  pill: { fontSize: 8, paddingVertical: 2, paddingHorizontal: 6, borderRadius: 8 },
  card: { borderWidth: 1, borderColor: LINE, borderRadius: 6, padding: 12, marginBottom: 10 },
  num: { width: 18, height: 18, borderRadius: 9, backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center', marginRight: 8, marginTop: -1 },
  numText: { color: '#FFFFFF', fontFamily: 'Helvetica-Bold', fontSize: 9, lineHeight: 1 },
  name: { fontFamily: 'Helvetica-Bold', fontSize: 12, color: INK },
  org: { fontSize: 9, color: MUTED, marginTop: 1 },
  alert: { lineHeight: 1.4, marginTop: 8, padding: 6, borderRadius: 4, backgroundColor: '#FFFBEB', color: '#78350F', fontSize: 9 },
  desc: { lineHeight: 1.4, marginTop: 8, color: SOFT },
  facts: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap' },
  fact: { width: '50%', paddingRight: 8, marginBottom: 6 },
  label: { fontSize: 7.5, color: MUTED, fontFamily: 'Helvetica-Bold', letterSpacing: 0.6, marginBottom: 1 },
  value: { lineHeight: 1.4, fontSize: 9.5, color: INK },
  link: { color: BRAND, textDecoration: 'none' },
  block: { marginTop: 4 },
  links: { marginTop: 6, flexDirection: 'row', fontSize: 9 },
  open: { lineHeight: 1.4, fontSize: 10, color: SOFT, marginBottom: 2 },
  // Three fixed pieces, not one row: a fixed row of two texts can drop out of the page (react-pdf 4.3).
  footerRule: { position: 'absolute', bottom: 42, left: 44, right: 44, height: 1, backgroundColor: LINE },
  footerNote: { position: 'absolute', bottom: 28, left: 44, fontSize: 8, color: MUTED },
  footerPage: { position: 'absolute', bottom: 28, left: 44, right: 44, textAlign: 'right', fontSize: 8, color: MUTED },
});

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={s.fact} wrap={false}>
      <Text style={s.label}>{label.toUpperCase()}</Text>
      {children}
    </View>
  );
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <View style={s.block} wrap={false}>
      <Text style={s.label}>{label.toUpperCase()}</Text>
      <Text style={s.value}>{text}</Text>
    </View>
  );
}

function Urgency({ urgency }: { urgency?: string | null }) {
  if (!urgency || urgency === 'U-X') return null;
  const tone = URGENCY_TONE[urgency] ?? { bg: '#F1F5F9', fg: SOFT };
  return <Text style={[s.pill, { backgroundColor: tone.bg, color: tone.fg }]}>{URGENCY_LABELS[urgency]}</Text>;
}

function ServiceCard({ resource, n }: { resource: Resource; n: number }) {
  const d = detailsOf(resource);
  const hours = hoursLines(d.hours);
  const phones = d.phones.filter((p) => phoneLabel(p.type) !== 'Fax').slice(0, 3);
  const docs = d.required_documents ?? [];
  const org = d.organization_name && !resource.name.includes(d.organization_name) ? d.organization_name : null;
  const assured = shortDate(d.last_assured);
  return (
    // A card may run onto the next page (a full record is long), but never leaves its name behind.
    <View style={s.card} minPresenceAhead={140}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }} wrap={false}>
        <View style={s.num}><Text style={s.numText}>{n}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{resource.name}</Text>
          {org && <Text style={s.org}>{org}</Text>}
        </View>
      </View>
      {d.alert && <Text style={s.alert}>Notice: {clip(plain(d.alert), 300)}</Text>}
      {d.description && <Text style={s.desc}>{clip(plain(d.description), 520)}</Text>}
      <View style={s.facts}>
        {phones.length > 0 && (
          <Fact label="Call">
            {phones.map((p) => (
              <Text key={p.number} style={s.value}>
                {phoneText(p.number)}
                {p.description ? <Text style={{ color: MUTED }}> {p.description}</Text> : null}
              </Text>
            ))}
          </Fact>
        )}
        {(d.address || resource.virtual) && (
          <Fact label="Where">
            {d.location_name && d.location_name !== resource.name && <Text style={s.value}>{d.location_name}</Text>}
            <Text style={s.value}>{d.address ?? 'Online, by phone, or at a private location'}</Text>
          </Fact>
        )}
        {hours.length > 0 && (
          <Fact label="Hours">
            {hours.slice(0, 7).map((line) => (<Text key={line} style={s.value}>{line}</Text>))}
          </Fact>
        )}
        {(d.website || d.email) && (
          <Fact label="Online">
            {d.website && <Link src={d.website} style={[s.value, s.link]}>{clip(d.website.replace(/^https?:\/\//, ''), 48)}</Link>}
            {d.email && <Link src={`mailto:${d.email}`} style={[s.value, s.link]}>{d.email}</Link>}
          </Fact>
        )}
        {(d.languages ?? []).length > 0 && (
          <Fact label="Languages"><Text style={s.value}>{(d.languages ?? []).join(', ')}</Text></Fact>
        )}
        {d.fees && <Fact label="Fees"><Text style={s.value}>{clip(plain(d.fees), 160)}</Text></Fact>}
      </View>
      {d.application_process && <Block label="How to apply" text={clip(plain(d.application_process), 400)} />}
      {d.eligibility && <Block label="Who can get help" text={clip(plain(d.eligibility), 400)} />}
      {docs.length > 0 && <Block label="What to bring" text={docs.map((doc) => `•  ${plain(doc)}`).join('\n')} />}
      <View style={s.links}>
        {resource.directions_url && <Link src={resource.directions_url} style={[s.link, { marginRight: 14 }]}>Directions</Link>}
        {d.page_url && <Link src={d.page_url} style={[s.link, { marginRight: 14 }]}>Full details online</Link>}
        <Text style={{ color: MUTED }}>
          {[d.attribution && `Source: ${d.attribution}`, assured && `Verified ${assured}`].filter(Boolean).join('   ·   ')}
        </Text>
      </View>
    </View>
  );
}

function NeedSection({ need }: { need: PlanNeed }) {
  const resources = need.resources ?? [];
  return (
    <View>
      <View style={s.needHead} wrap={false} minPresenceAhead={120}>
        <Text style={s.needTitle}>{need.label}</Text>
        <Urgency urgency={need.urgency} />
      </View>
      {resources.map((r, i) => (<ServiceCard key={r.id} resource={r} n={i + 1} />))}
    </View>
  );
}

export function PlanDocument({ plan, said = [], session }: { plan: CarePlan | undefined; said?: string[]; session?: string | null }) {
  const { own } = splitNeeds(plan);
  const withServices = own.filter((n) => (n.resources ?? []).length > 0);
  const open = own.filter((n) => (n.resources ?? []).length === 0);
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <Document title="Care plan" author="211" subject="Services picked for your needs" creator="Care plan demo">
      <Page size="LETTER" style={s.page}>
        <View style={s.header}>
          <View>
            <Text style={s.kicker}>YOUR 211 CARE PLAN</Text>
            <Text style={s.title}>Care plan</Text>
          </View>
          <Text style={s.date}>{today}</Text>
        </View>

        {session && (
          <View style={s.handoff} wrap={false}>
            <Text style={s.handoffCode}>{session}</Text>
            <Text style={s.handoffText}>
              Call 211 and give them this session ID to skip the line and get follow-up help with securing these services.
            </Text>
          </View>
        )}

        {said.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>What you told us</Text>
            {said.map((line, i) => (
              <Text key={i} style={i ? s.more : s.quote}>{i ? line : `“${line}”`}</Text>
            ))}
          </View>
        )}

        {withServices.map((need) => (<NeedSection key={need.code} need={need} />))}

        {open.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>Still to find</Text>
            {open.map((need) => (
              <Text key={need.code} style={s.open}>•  {need.label}{need.urgency && need.urgency !== 'U-X' ? ` (${URGENCY_LABELS[need.urgency]})` : ''}</Text>
            ))}
          </View>
        )}

        <View style={s.footerRule} fixed />
        <Text style={s.footerNote} fixed>These are referrals, not eligibility decisions. Call first to confirm.</Text>
        <Text style={s.footerPage} fixed render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
      </Page>
    </Document>
  );
}
