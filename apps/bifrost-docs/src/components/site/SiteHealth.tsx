import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, Clock3, ExternalLink, Globe, History, Loader2, Network, OctagonAlert, RefreshCw, Search, ShieldCheck, ShieldAlert } from "lucide-react";
import { invalidateTable, useWorkflowMutation } from "@/lib/data";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ago, CERT_LEVELS, compareChecks, daysPhrase, daysUntil, expiryLevel, isStale, REGISTRATION_LEVELS, shortDate, SITE_CHECK_NOW, SITE_CHECKS_TABLE,
  STATUS_LABEL, useDashTiles, useDnsChanges, useSiteCheck, useSiteChecks, WEB_LABEL, webLevel,
  type DashTile, type HealthStatus, type SiteCheck, type SiteTypeKey,
} from "@/lib/siteHealth";
import "./SiteHealth.css";

const STATUS_ICON = { ok: CheckCircle2, warning: AlertTriangle, critical: OctagonAlert, unknown: CircleDashed } as const;

export function HealthBadge({ status, label }: { status: HealthStatus; label?: string }) {
  const Icon = STATUS_ICON[status];
  return <span className="sh-badge" data-status={status}><Icon size={13} aria-hidden="true" />{label ?? STATUS_LABEL[status]}</span>;
}

function Metric({ label, value, sub, status }: { label: string; value: React.ReactNode; sub?: React.ReactNode; status: HealthStatus }) {
  return <div className="sh-metric" data-status={status}>
    <span className="sh-metric__label">{label}</span>
    <span className="sh-metric__value">{value}</span>
    {sub ? <span className="sh-metric__sub">{sub}</span> : null}
  </div>;
}

function daysValue(days: number | null) {
  if (days === null) return "—";
  if (days < 0) return "Expired";
  return <>{days.toLocaleString()}<small>d</small></>;
}

function certMetric(check: SiteCheck) {
  const days = daysUntil(check.cert_expires_at);
  const label = check.cert_live === false && check.cert_expires_at ? "Cert (recorded)" : "Certificate";
  if (!check.cert_expires_at) return <Metric label="Certificate" value="—" sub={check.type_key === "domains" && check.web_state === "no_site" ? "No website" : "Not checked"} status="unknown" />;
  const trusted = check.cert_trusted === false ? "Untrusted" : check.cert_issuer ?? undefined;
  return <Metric label={label} value={daysValue(days)} sub={trusted} status={check.cert_trusted === false ? "warning" : expiryLevel(days, ...CERT_LEVELS)} />;
}

function registrationMetric(check: SiteCheck) {
  const registration = check.registration;
  if (registration?.registered === false) return <Metric label="Registration" value="None" sub="Not registered" status="warning" />;
  if (!check.registration_expires_at) return <Metric label="Registration" value="—" sub={registration?.error ?? "Not checked"} status="unknown" />;
  const days = daysUntil(check.registration_expires_at);
  return <Metric label="Renews" value={shortDate(check.registration_expires_at).replace(/,? \d{4}$/, "")} sub={`${new Date(String(check.registration_expires_at)).getFullYear()} · ${check.registrar ?? "Registrar unknown"}`} status={expiryLevel(days, ...REGISTRATION_LEVELS)} />;
}

function webMetric(check: SiteCheck) {
  const state = check.web_state ?? "no_site";
  return <Metric label="Website" value={state === "no_site" ? "None" : check.web_status ? String(check.web_status) : "—"} sub={WEB_LABEL[state]} status={webLevel(state)} />;
}

function hostLabel(check: SiteCheck) {
  if (!check.host) return null;
  return check.port && check.port !== 443 ? `${check.host}:${check.port}` : check.host;
}

function SiteCard({ check, href, organizationName }: { check: SiteCheck; href: string; organizationName?: string }) {
  const domain = check.type_key === "domains";
  const title = check.target_name || check.host || "Unnamed";
  const recent = daysUntil(check.dns_changed_at);
  const dnsRecent = recent !== null && recent >= -7;
  return <Link to={href} className="sh-card" data-status={check.status}>
    <span className="sh-card__head">
      <span className="sh-card__icon" aria-hidden="true">{domain ? <Globe size={16} /> : <ShieldCheck size={16} />}</span>
      <span className="sh-card__names">
        <span className="sh-card__name">{title}</span>
        <span className="sh-card__sub">{organizationName ? `${organizationName} · ` : ""}{domain ? (check.web_title || (check.web_state === "no_site" ? "No website" : hostLabel(check))) : (hostLabel(check) ?? "No hostname")}</span>
      </span>
      <HealthBadge status={check.status} />
    </span>
    <span className="sh-card__metrics">{certMetric(check)}{domain ? registrationMetric(check) : null}{domain ? webMetric(check) : null}</span>
    <span className="sh-card__foot">
      {check.status !== "ok" && check.summary ? <span className="sh-card__summary">{check.summary}</span> : <span className="sh-card__summary sh-card__summary--muted">Checked {ago(check.checked_at)}</span>}
      {dnsRecent ? <span className="sh-pill"><History size={12} aria-hidden="true" />DNS changed {ago(check.dns_changed_at)}</span> : null}
    </span>
  </Link>;
}

type Filter = "attention" | "all" | "ok" | "unknown";

/** Card overview of every domain or certificate check, most urgent first. */
export function SiteHealthBoard({ typeKey, organizationId, search, hrefFor, organizationNames }: {
  typeKey: SiteTypeKey; organizationId: string; search: string; hrefFor: (check: SiteCheck) => string; organizationNames?: Map<string, string>;
}) {
  const { data, loading, error } = useSiteChecks(typeKey, organizationId);
  const [filter, setFilter] = useState<Filter>("all");
  const counts = useMemo(() => ({
    attention: data.filter((check) => check.status === "critical" || check.status === "warning").length,
    ok: data.filter((check) => check.status === "ok").length,
    unknown: data.filter((check) => check.status === "unknown").length,
  }), [data]);
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return data
      .filter((check) => filter === "all" || (filter === "attention" ? check.status === "critical" || check.status === "warning" : check.status === filter))
      .filter((check) => !needle || [check.target_name, check.host, check.web_title, check.registrar, check.cert_issuer].some((value) => String(value ?? "").toLowerCase().includes(needle)))
      .sort(compareChecks);
  }, [data, filter, search]);
  const noun = typeKey === "domains" ? "domains" : "certificates";
  if (loading) return <div className="sh-board"><div className="sh-grid">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-44" />)}</div></div>;
  if (error) return <BfAlert tone="danger" title="Health checks could not load">{error}</BfAlert>;
  if (!data.length) return <div className="sh-empty"><CircleDashed size={20} aria-hidden="true" /><p>No live checks yet. {noun === "domains" ? "Domains" : "Certificates"} are checked every morning; new records appear after the next run.</p></div>;
  const lastRun = data.reduce((latest, check) => (check.checked_at && check.checked_at > latest ? check.checked_at : latest), "");
  const segments: Array<{ key: Filter; label: string; count: number; status?: HealthStatus }> = [
    { key: "all", label: `All ${noun}`, count: data.length },
    { key: "attention", label: "Needs attention", count: counts.attention, status: counts.attention ? "warning" : "ok" },
    { key: "ok", label: "Healthy", count: counts.ok, status: "ok" },
    { key: "unknown", label: "Not checkable", count: counts.unknown, status: "unknown" },
  ];
  return <div className="sh-board">
    <div className="sh-summary" role="group" aria-label="Filter by health">
      {segments.map((segment) => <button key={segment.key} type="button" className="sh-segment" data-status={segment.status} aria-pressed={filter === segment.key} onClick={() => setFilter(segment.key)}>
        <span className="sh-segment__count">{segment.count.toLocaleString()}</span><span className="sh-segment__label">{segment.label}</span>
      </button>)}
      <span className="sh-summary__meta"><Clock3 size={13} aria-hidden="true" />Last checked {ago(lastRun)}</span>
    </div>
    {visible.length ? <div className="sh-grid">{visible.map((check) => <SiteCard key={check.id} check={check} href={hrefFor(check)} organizationName={organizationId ? undefined : organizationNames?.get(check.organization_id)} />)}</div>
      : <div className="sh-empty"><Search size={18} aria-hidden="true" /><p>No {noun} match this filter.</p></div>}
  </div>;
}

function Row({ label, children, mono = false }: { label: string; children: React.ReactNode; mono?: boolean }) {
  if (children === null || children === undefined || children === "" || children === false) return null;
  return <div className="sh-row"><dt>{label}</dt><dd className={mono ? "sh-mono" : undefined}>{children}</dd></div>;
}

function Section({ title, icon: Icon, status, children }: { title: string; icon: typeof Globe; status?: HealthStatus; children: React.ReactNode }) {
  return <section className="sh-section" data-status={status}>
    <header><Icon size={15} aria-hidden="true" /><h3>{title}</h3>{status && status !== "ok" ? <HealthBadge status={status} label={status === "unknown" ? "Unknown" : undefined} /> : null}</header>
    <dl>{children}</dl>
  </section>;
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:" ? url.href : null; } catch { return null; }
}

const DNS_ORDER = ["A", "AAAA", "MX", "NS", "TXT", "DMARC", "CAA"];

/** Live status, detail and DNS history for one domain or certificate record. */
export function SiteHealthPanel({ typeKey, targetId, organizationId, canCheck }: { typeKey: SiteTypeKey; targetId: string; organizationId: string; canCheck: boolean }) {
  const [refresh, setRefresh] = useState(0);
  const { data: check, loading, error } = useSiteCheck(targetId, organizationId, refresh);
  const changes = useDnsChanges(typeKey === "domains" ? targetId : null, organizationId, refresh);
  const checkNow = useWorkflowMutation<SiteCheck>(SITE_CHECK_NOW);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  async function runCheck() {
    setBusy(true); setFailure("");
    try { await checkNow.mutate({ type_key: typeKey, target_id: targetId }); invalidateTable(SITE_CHECKS_TABLE); setRefresh((value) => value + 1); }
    catch (cause) { setFailure(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  const action = canCheck ? <BfButton variant="secondary" icon={busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} disabled={busy} onClick={() => void runCheck()}>{busy ? "Checking…" : "Check now"}</BfButton> : null;
  if (loading && !check) return <div className="sh-panel"><Skeleton className="h-24" /></div>;
  if (error) return <BfAlert tone="danger" title="Live status could not load">{error}</BfAlert>;
  if (!check) return <div className="sh-panel"><div className="sh-hero" data-status="unknown"><CircleDashed size={22} aria-hidden="true" /><div><strong>Not checked yet</strong><p>Live checks run every morning.{canCheck ? " Check it now to see its status." : ""}</p></div>{action}</div>{failure && <BfAlert tone="danger" title="Check failed">{failure}</BfAlert>}</div>;
  const tls = check.tls ?? null;
  const registration = check.registration ?? null;
  const web = check.web ?? null;
  const certDays = daysUntil(check.cert_expires_at);
  const regDays = daysUntil(check.registration_expires_at);
  const HeroIcon = STATUS_ICON[check.status];
  const problems = (check.findings ?? []).filter((finding) => finding.level !== "ok");
  const notes = (check.findings ?? []).filter((finding) => finding.level === "ok");
  const finalUrl = safeHttpUrl(check.web_final_url);
  const dnsTypes = DNS_ORDER.filter((type) => (check.dns?.[type] ?? []).length);
  return <div className="sh-panel">
    <div className="sh-hero" data-status={check.status}>
      <HeroIcon size={22} aria-hidden="true" />
      <div><strong>{check.status === "ok" ? "Healthy" : check.summary}</strong><p>Checked live {ago(check.checked_at)}{check.host ? <> · <span className="sh-mono">{hostLabel(check)}</span></> : null}</p></div>
      {action}
    </div>
    {failure && <BfAlert tone="danger" title="Check failed">{failure}</BfAlert>}
    {problems.length > 1 || notes.length ? <ul className="sh-findings">{[...problems, ...notes].map((finding, index) => { const Icon = STATUS_ICON[finding.level]; return <li key={index} data-status={finding.level}><Icon size={14} aria-hidden="true" />{finding.text}</li>; })}</ul> : null}
    <div className="sh-sections">
      <Section title="Certificate" icon={check.cert_trusted === false ? ShieldAlert : ShieldCheck} status={tls?.reachable ? (check.cert_trusted === false || tls.hostname_match === false ? "warning" : expiryLevel(certDays, ...CERT_LEVELS)) : check.cert_expires_at ? expiryLevel(certDays, ...CERT_LEVELS) : "unknown"}>
        {tls?.reachable ? <>
          <Row label="Expires">{shortDate(check.cert_expires_at)} <span className="sh-dim">({daysPhrase(certDays)})</span></Row>
          <Row label="Issuer">{[tls.issuer, tls.issuer_cn && tls.issuer_cn !== tls.issuer ? tls.issuer_cn : null].filter(Boolean).join(" · ")}</Row>
          <Row label="Trusted">{tls.trusted ? "Yes" : `No — ${tls.trust_error ?? "verification failed"}`}</Row>
          <Row label="Covers host">{tls.hostname_match ? "Yes" : "No"}</Row>
          <Row label="Names" mono>{tls.sans?.length ? tls.sans.slice(0, 6).join(", ") + (tls.sans.length > 6 ? ` +${tls.sans.length - 6} more` : "") : null}</Row>
          <Row label="Valid from">{shortDate(tls.not_before)}</Row>
        </> : <>
          <Row label="Live check">{tls?.error ?? (check.host ? "Not checked" : "No hostname to check")}</Row>
          <Row label="Recorded expiry">{check.cert_expires_at ? <>{shortDate(check.cert_expires_at)} <span className="sh-dim">({daysPhrase(certDays)})</span></> : null}</Row>
        </>}
      </Section>
      {typeKey === "domains" ? <Section title="Registration" icon={Globe} status={registration?.registered === false ? "warning" : registration?.verified ? expiryLevel(regDays, ...REGISTRATION_LEVELS) : "unknown"}>
        {registration?.registered === false ? <Row label="Status">Not registered. Archive this record if the domain is no longer used.</Row> : <>
          <Row label="Expires">{check.registration_expires_at ? <>{shortDate(check.registration_expires_at)} <span className="sh-dim">({daysPhrase(regDays)})</span></> : registration?.error ?? null}</Row>
          <Row label="Registrar">{check.registrar}</Row>
          <Row label="Registered as" mono>{registration?.registered_domain}</Row>
          <Row label="Name servers" mono>{check.nameservers?.length ? check.nameservers.join(", ") : null}</Row>
          <Row label="Registered">{registration?.registered_at ? shortDate(registration.registered_at) : null}</Row>
        </>}
      </Section> : null}
      {typeKey === "domains" ? <Section title="Website" icon={Network} status={webLevel(check.web_state)}>
        <Row label="Status">{WEB_LABEL[check.web_state ?? "no_site"]}{check.web_status ? <span className="sh-dim"> · HTTP {check.web_status}</span> : null}</Row>
        <Row label="Title">{check.web_title}</Row>
        <Row label="Lands on">{finalUrl ? <a className="sh-link" href={finalUrl} target="_blank" rel="noopener noreferrer">{finalUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}<ExternalLink size={12} aria-hidden="true" /></a> : null}</Row>
        <Row label="Response">{web?.ms ? `${web.ms.toLocaleString()} ms${web.redirects ? ` · ${web.redirects} redirect${web.redirects === 1 ? "" : "s"}` : ""}` : web?.detail ?? null}</Row>
        <Row label="Server">{web?.server}</Row>
      </Section> : null}
    </div>
    {typeKey === "domains" && dnsTypes.length ? <section className="sh-dns" aria-label="DNS records">
      <header><Network size={15} aria-hidden="true" /><h3>DNS records</h3></header>
      <dl>{dnsTypes.map((type) => <div key={type} className="sh-dns__row"><dt>{type === "DMARC" ? "DMARC" : type}</dt><dd>{(check.dns?.[type] ?? []).map((value) => <code key={value}>{value}</code>)}</dd></div>)}</dl>
    </section> : null}
    {typeKey === "domains" ? <section className="sh-history" aria-label="DNS change history">
      <header><History size={15} aria-hidden="true" /><h3>DNS changes</h3></header>
      {changes.data.length ? <ol>{changes.data.map((change) => <li key={change.id}>
        <time dateTime={change.detected_at}>{shortDate(change.detected_at)}</time>
        <div>{change.changes.map((item) => <p key={item.record_type}><strong>{item.record_type}</strong>{item.added.map((value) => <code key={`+${value}`} className="sh-added">+ {value}</code>)}{item.removed.map((value) => <code key={`-${value}`} className="sh-removed">− {value}</code>)}</p>)}</div>
      </li>)}</ol> : <p className="sh-dim">{changes.loading ? "Loading…" : "No changes recorded since monitoring began."}</p>}
    </section> : null}
  </div>;
}

/** Status tiles any workflow can publish for an organization (docs-dash-tiles). */
export function DashTiles({ organizationId }: { organizationId: string }) {
  const { data, loading } = useDashTiles(organizationId);
  if (loading || !data.length) return null;
  return <section className="sh-tiles" aria-label="Status">
    {data.map((tile: DashTile) => {
      const stale = isStale(tile);
      const status: HealthStatus = stale ? "unknown" : tile.status;
      const Icon = STATUS_ICON[status];
      const body = <>
        <span className="sh-tile__top"><Icon size={16} aria-hidden="true" /><span className="sh-tile__title">{tile.title}</span>{tile.link ? <ArrowRight size={14} aria-hidden="true" className="sh-tile__arrow" /> : null}</span>
        <span className="sh-tile__value">{tile.value}</span>
        {tile.message ? <span className="sh-tile__message">{tile.message}</span> : null}
        <span className="sh-tile__meta">{stale ? `Not updated since ${ago(tile.updated_at)}` : [tile.message !== tile.detail ? tile.detail : null, `Updated ${ago(tile.updated_at)}`].filter(Boolean).join(" · ")}</span>
      </>;
      return tile.link && tile.link.startsWith("/") ? <Link key={tile.id} to={tile.link} className="sh-tile" data-status={status}>{body}</Link> : <div key={tile.id} className="sh-tile" data-status={status}>{body}</div>;
    })}
  </section>;
}

/** Compact health cell for table views. */
export function HealthCell({ check }: { check: SiteCheck | undefined }) {
  if (!check) return <span className="sh-dim">Not checked</span>;
  return <span className="sh-cell" title={check.summary}><HealthBadge status={check.status} />{check.status !== "ok" && check.summary ? <span className="sh-cell__text">{check.summary}</span> : null}</span>;
}
