import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ErrorInfo, type FormEvent, type ReactNode } from "react";
import { ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, AudioLines, Check, ChevronDown, CircleHelp, Compass, ExternalLink, Eye, Footprints, Link2, LoaderCircle, Map, MoveUpRight, Play, Plus, ScanEye, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Waves } from "lucide-react";
import type { Assumption, Metaphor, Quantity, ReferenceObject, WorldSpec } from "@fathom/spec";
import type { WalkProgress } from "./Canvas";
import { AVATAR_LOOKS, type AvatarLook } from "@fathom/renderer/avatar";
import { fetchWorld, getWorldSlug, request, type CreateWorldPayload, type ManualQuantity, type ParsePayload } from "./api";
import { walkAudio } from "./walkAudio";
import { formatCubeApproximation, formatEstimateComparison, formatMassDisplay, formatMaterialDays, formatMeasure } from "./formatters";
import { formatRateAmount, getPersonalShare, getRateExperience, missingPersonalShareAssumptions, missingRateAssumptions, type RateExperience } from "./experiences";
import { altitudeBenchmarksFor, altitudeFieldSize, type AltitudeBenchmark } from "./altitude";

const WalkCanvas = lazy(() => import("./Canvas").then((module) => ({ default: module.WalkCanvas })));

class WalkErrorBoundary extends Component<{ onFailure: () => void; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(_error: Error, _info: ErrorInfo) { this.props.onFailure(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
function exitFullscreenSafely() {
  if (!document.fullscreenElement) return;
  try { void document.exitFullscreen?.().catch(() => {}); } catch { /* The browser may already have closed the document surface. */ }
}

type Route = { path: string; query: URLSearchParams };
type GalleryItem = Pick<WorldSpec, "id" | "claim" | "quantity" | "createdAt"> & { metaphor: Metaphor; scale: WorldSpec["encoding"]["scale"]; sources: WorldSpec["sources"]; parentSlug?: string };
type ComparePayload = { specs: WorldSpec[]; commonScale: number; scaleKind: "grouping" | "linear" | "time"; notice?: string; metric: { lane1: number; lane2: number; unit: string; label: string } };
const dimensions: Quantity["dimension"][] = ["count", "mass", "volume", "area", "length", "duration", "money", "rate", "proportion", "energy"];
const referenceOptions: ReferenceObject[] = ["human", "door", "bus", "hdb_flat", "basketball_court", "football_pitch", "shipping_container", "olympic_pool"];
function initialAvatarIndex() {
  try {
    const stored = Number(localStorage.getItem("fathom-avatar-look"));
    if (Number.isInteger(stored) && stored >= 0 && stored < AVATAR_LOOKS.length) return stored;
  } catch { /* A fresh local choice is still available without storage. */ }
  return Math.floor(Math.random() * AVATAR_LOOKS.length);
}
function initialAvatarHeight() {
  try {
    const stored = Number(localStorage.getItem("fathom-avatar-height"));
    if (Number.isFinite(stored) && stored >= 1.4 && stored <= 2) return stored;
  } catch { /* Use the default height when storage is unavailable. */ }
  return 1.72;
}

export function App() {
  const [route, setRoute] = useState<Route>(() => ({ path: window.location.pathname, query: new URLSearchParams(window.location.search) }));
  const [routeNotice, setRouteNotice] = useState("");
  const navigate = useCallback((path: string, replace = false) => {
    if (replace) window.history.replaceState({}, "", path);
    else window.history.pushState({}, "", path);
    setRoute({ path: window.location.pathname, query: new URLSearchParams(window.location.search) });
    const anchor = window.location.hash.slice(1);
    requestAnimationFrame(() => anchor ? document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth" }) : window.scrollTo(0, 0));
  }, []);
  const redirectLegacyWorld = useCallback((id: string) => {
    navigate(`/w/${encodeURIComponent(id)}`, true);
    setRouteNotice("This world was updated with new verified sources.");
    window.setTimeout(() => setRouteNotice(""), 5000);
  }, [navigate]);
  useEffect(() => { const pop = () => setRoute({ path: window.location.pathname, query: new URLSearchParams(window.location.search) }); window.addEventListener("popstate", pop); return () => window.removeEventListener("popstate", pop); }, []);
  const goHome = () => navigate("/");
  const goGallery = () => navigate("/gallery");
  const shareSlug = route.path.match(/^\/w\/([^/]+)/)?.[1];

  useEffect(() => {
    if (!shareSlug) return;
    document.title = "A number you can walk through — Fathom";
    const meta = document.querySelector('meta[property="og:image"]') ?? document.createElement("meta");
    meta.setAttribute("property", "og:image"); meta.setAttribute("content", `${window.location.origin}/api/worlds/${shareSlug}/card.svg`); document.head.appendChild(meta);
    const url = document.querySelector('meta[property="og:url"]') ?? document.createElement("meta");
    url.setAttribute("property", "og:url"); url.setAttribute("content", window.location.href); document.head.appendChild(url);
  }, [shareSlug]);

  useEffect(() => {
    if (route.path === "/gallery") document.title = "The Field Notes — Fathom";
    else if (route.path === "/compare") document.title = "Compare two quantities — Fathom";
    else if (route.path === "/") document.title = "Fathom — Numbers you can walk through";
    else if (!route.path.startsWith("/w/")) document.title = "Page not found — Fathom";
  }, [route.path]);
  if (route.path === "/gallery") return <><Header navigate={navigate} active="gallery" /><GalleryPage route={route} navigate={navigate} /></>;
  if (route.path === "/compare") return <><Header navigate={navigate} active="compare" /><ComparePage route={route} navigate={navigate} /></>;
  if (route.path.startsWith("/w/")) return <><Header navigate={navigate} /><WalkPage key={decodeURIComponent(getWorldSlug(route.path))} slug={decodeURIComponent(getWorldSlug(route.path))} navigate={navigate} onLegacyRedirect={redirectLegacyWorld} />{routeNotice && <div className="toast" role="status">{routeNotice}</div>}</>;
  if (route.path === "/") return <><Header navigate={navigate} /><HomePage navigate={navigate} /></>;
  return <><Header navigate={navigate} /><main className="route-error"><div className="eyebrow">404 / NOT FOUND</div><h1>This page<br /><em>is off the map.</em></h1><p>The address does not point to a Fathom world or page.</p><button className="button-primary" onClick={() => navigate("/")}>Return home <ArrowRight size={15} /></button></main></>;
}

function Header({ navigate, active }: { navigate: (path: string) => void; active?: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const go = (path: string) => { setMenuOpen(false); navigate(path); };
  return <header className="site-header">
    <button className="brand" onClick={() => navigate("/")} aria-label="Fathom home"><span className="brand-mark"><span /><span /><span /><span /></span><span>fathom</span></button>
    <nav className={menuOpen ? "mobile-open" : ""} aria-label="Main navigation"><button className={active === "gallery" ? "nav-active" : ""} onClick={() => go("/gallery")}>The gallery</button><button className={active === "compare" ? "nav-active" : ""} onClick={() => go("/compare")}>Compare</button><a href="/#how" onClick={(event) => { event.preventDefault(); go("/#how"); }}>How it works</a></nav>
    <div className="header-actions"><button className="header-cta" onClick={() => go("/#create")}>Build a world <ArrowUpRight size={15} /></button><button className="menu-toggle" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? "×" : "☰"}</button></div>
  </header>;
}

function HomePage({ navigate }: { navigate: (path: string) => void }) {
  const [example, setExample] = useState<{ claim: string; source: string; assumptions?: (Omit<Assumption, "sourceIndex"> & { sourceUrl?: string })[] } | null>(null);
  const examples = [
    { label: "Singapore food waste", claim: "Singapore generated 790,000 tonnes of food waste in 2025", source: "https://www.nea.gov.sg/our-services/waste-management/3r-programmes-and-resources/food-waste-management", assumptions: [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "A published food-waste density range begins at 120 kg/m³. This lower-bound estimate shows an upper-bound volume; composition and compaction change the actual volume.", sourceUrl: "https://link.springer.com/article/10.1007/s44173-026-00039-7" }] },
    { label: "Grand Canyon visitors", claim: "4,919,163 visitors to Grand Canyon National Park in Arizona in 2024", source: "https://home.nps.gov/grca/learn/management/statistics.htm" }
  ];
  return <main>
    <section className="hero-shell">
      <div className="hero-copy">
        <div className="eyebrow"><span className="eyebrow-rule" /> AN INSTRUMENT FOR SCALE</div>
        <h1>Numbers you can<br /><em>walk through.</em></h1>
        <p className="hero-description">Some things are too big to picture. Fathom turns a sourced number into a world you can move through, at the pace a person walks.</p>
        <div className="hero-proof"><div className="proof-icon"><Footprints size={17} /></div><span><strong>1.4 metres per second.</strong><br />Every walk has a fixed, human pace.</span></div>
        <a className="hero-link" href="#create">Make a number tangible <ArrowDownRight size={15} /></a>
      </div>
      <HeroArtwork />
      <div className="hero-index"><span>01</span><span className="index-line" /><span>THE WALK</span></div>
    </section>
    <section className="create-section" id="create">
      <div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-rule" /> START WITH A CLAIM</div><h2>Give a number<br /><em>some ground.</em></h2></div><p>Paste a claim and its source. We check the number against the fetched page before making a world.</p></div>
      <div className="example-chips" aria-label="Try a sourced example">{examples.map((item) => <button type="button" key={item.label} onClick={() => setExample(item)}>{item.label}</button>)}</div>
      <CreateForm key={example?.claim ?? "empty"} navigate={navigate} initialClaim={example?.claim ?? ""} initialSource={example?.source ?? ""} initialAssumptions={example?.assumptions} />
    </section>
    <section className="principles-section" id="how">
      <div className="principles-title"><span>WHY A WALK?</span><div className="fine-rule" /></div>
      <div className="principle-grid">
        <article><span className="principle-number">01 / MEASURED</span><div className="principle-icon"><Footprints size={20} /></div><h3>Time becomes distance.</h3><p>Every walk holds one pace: 1.4 metres a second. The duration is part of the measurement.</p></article>
        <article><span className="principle-number">02 / GROUNDED</span><div className="principle-icon"><ShieldCheck size={20} /></div><h3>Every number has a source.</h3><p>A world only opens after the claimed value is found in a fetched source. No citation, no walk.</p></article>
        <article><span className="principle-number">03 / LEGIBLE</span><div className="principle-icon"><ScanEye size={20} /></div><h3>The scale stays in view.</h3><p>When the world groups or maps a quantity, the scale statement remains on screen the whole way.</p></article>
      </div>
    </section>
    <footer className="site-footer"><Brand /><span>Built to make magnitude memorable.</span><button onClick={() => navigate("/gallery")}>Explore worlds <ArrowRight size={14} /></button></footer>
  </main>;
}

function HeroArtwork() {
  return <div className="hero-art" aria-label="Abstract low-poly landscape with a small human figure for scale" role="img">
    <div className="art-coordinate coord-top">WORLD 01<br />1 : 1</div>
    <div className="art-coordinate coord-bottom">N 01° 17′ 12″<br />A MEASURED LANDSCAPE</div>
    <div className="art-orbit" />
    <div className="art-sun" />
    <div className="art-horizon" />
    <div className="art-ridge ridge-back" /><div className="art-ridge ridge-mid" /><div className="art-ridge ridge-front" />
    <div className="art-path"><span /><span /><span /><span /><span /><span /></div>
    <div className="art-person"><i /><b /><span /></div>
    <div className="art-markers"><i /><i /><i /><i /><i /><i /><i /></div>
    <div className="art-distance"><span className="distance-pin" /><span>45 m<br /><small>THE WALK AHEAD</small></span></div>
    <div className="art-caption"><span>FIG. 01</span><span>A NUMBER, MADE PHYSICAL</span></div>
  </div>;
}

function CreateForm({ navigate, initialClaim = "", initialSource = "", initialAssumptions = [], onCreated }: { navigate: (path: string) => void; initialClaim?: string; initialSource?: string; initialAssumptions?: (Omit<Assumption, "sourceIndex"> & { sourceUrl?: string })[]; onCreated?: (spec: WorldSpec) => void }) {
  const [claim, setClaim] = useState(initialClaim);
  const [sourceUrl, setSourceUrl] = useState(initialSource);
  const [analysis, setAnalysis] = useState<Extract<ParsePayload, { ok: true }> | null>(null);
  const [error, setError] = useState("");
  const [errorReason, setErrorReason] = useState("");
  const [busy, setBusy] = useState<"parse" | "build" | "" > ("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState<ManualQuantity>({ value: 0, unit: "", dimension: "count", subject: "", scope: "" });
  const [assumptionOpen, setAssumptionOpen] = useState(initialAssumptions.length > 0);
  const [assumption, setAssumption] = useState(() => initialAssumptions.find((item) => item.key === "bulk_density_kg_m3") ?? { key: "bulk_density_kg_m3", value: 0, unit: "kg/m³", note: "", sourceUrl: "" });
  const [metaphor, setMetaphor] = useState<Metaphor | "">("");

  const manualComplete = manualOpen && manual.value > 0 && !!manual.unit.trim() && !!manual.subject.trim() && !!manual.scope.trim();
  const submissionClaim = claim.trim() || (manualComplete ? manual.value + " " + manual.unit + " " + manual.subject + " in " + manual.scope : "");
  const canCheck = !!claim.trim() || (manualComplete && !!sourceUrl.trim());
  const formBody = (): CreateWorldPayload => {
    const assumptions = assumption.value > 0 && assumption.note.trim() ? [{ ...assumption, ...((assumption.sourceUrl ?? "").trim() ? { sourceUrl: assumption.sourceUrl!.trim() } : {}) }] : undefined;
    return { input: submissionClaim, ...(sourceUrl.trim() ? { sourceUrl: sourceUrl.trim() } : {}), ...(manualComplete ? { manual } : {}), ...(assumptions ? { assumptions } : {}), ...(metaphor ? { metaphor } : {}) };
  };
  const analyze = async (event?: FormEvent) => {
    event?.preventDefault(); setBusy("parse"); setError(""); setErrorReason(""); setAnalysis(null);
    if (!canCheck) { setBusy(""); setError("Enter a claim, or complete the manual quantity fields and add its source URL."); setErrorReason("no_quantity"); return; }
    for (const candidate of [sourceUrl, manualComplete ? sourceUrl : "", assumption.sourceUrl ?? ""]) {
      if (!candidate.trim()) continue;
      try { const parsed = new URL(candidate); if (!["http:", "https:"].includes(parsed.protocol)) throw new Error(); }
      catch { setBusy(""); setError("Enter a valid public HTTP or HTTPS URL."); setErrorReason("invalid_url"); return; }
    }
    try {
      const result = await request<ParsePayload>("/api/parse", formBody());
      if (!result.ok) { setError(result.detail); setErrorReason(result.reason); setAnalysis(null); if (result.reason === "no_quantity" || /quantity|scope|subject/i.test(result.detail)) setManualOpen(true); return; }
      setAnalysis(result); setMetaphor(defaultMetaphor(result.quantity.dimension));
      if (result.quantity.dimension === "mass") setAssumption((current) => ({ ...current, key: "bulk_density_kg_m3", unit: "kg/m³" }));
    } catch (caught) { const detail = caught instanceof Error ? caught.message : "Could not check this claim."; setError(detail); setErrorReason(/source|fetch/i.test(detail) ? "no_source" : "unverifiable"); }
    finally { setBusy(""); }
  };
  const build = async () => {
    setBusy("build"); setError(""); setErrorReason("");
    try {
      const result = await request<{ slug: string; spec: WorldSpec }>("/api/worlds", formBody());
      if (onCreated) onCreated(result.spec); else navigate(`/w/${result.slug}`);
    } catch (caught) { const detail = caught instanceof Error ? caught.message : "This world could not be built."; setError(detail); setErrorReason(/source|fetch/i.test(detail) ? "no_source" : "unverifiable"); }
    finally { setBusy(""); }
  };
  const needManual = errorReason === "no_quantity" || error.toLowerCase().includes("quantity") || error.toLowerCase().includes("scope") || error.toLowerCase().includes("subject");

  return <div className="create-card">
    <div className="create-card-top"><div className="step-tag"><span>01</span> THE CLAIM</div><span className="privacy-note"><ShieldCheck size={14} /> Sources checked before build</span></div>
    <form onSubmit={analyze} noValidate>
      <label className="field-label" htmlFor="claim-input">What number do you want to understand?</label>
      <textarea id="claim-input" value={claim} onChange={(event) => setClaim(event.target.value)} placeholder="Example: Singapore generated 790,000 tonnes of food waste in 2025" rows={3} required={!manualComplete} />
      <label className="field-label source-label" htmlFor="source-input"><Link2 size={14} /> Source URL <span>optional if Fathom can find one</span></label>
      <input id="source-input" type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://publisher.org/report" />
      <div className="form-foot"><span className="field-hint">Fathom searches when no URL is given; manual quantities need a source URL.</span><button className="button-primary" type="submit" disabled={busy !== "" || !canCheck}>{busy === "parse" ? <><LoaderCircle className="spin" size={16} /> Checking source</> : <>Check this claim <ArrowRight size={15} /></>}</button></div>
    </form>

    {(needManual || manualOpen) && <ManualFields manual={manual} setManual={setManual} />}
    <button className="text-disclosure" onClick={() => setManualOpen(!manualOpen)} aria-expanded={manualOpen}><Plus size={14} /> {manualOpen ? "Hide manual quantity entry" : "Enter the quantity manually"}<ChevronDown className={manualOpen ? "chevron-up" : ""} size={14} /></button>

    <button className="text-disclosure assumption-disclosure" onClick={() => setAssumptionOpen(!assumptionOpen)} aria-expanded={assumptionOpen}><SlidersHorizontal size={14} /> Add a sourced conversion assumption <ChevronDown className={assumptionOpen ? "chevron-up" : ""} size={14} /></button>
    {assumptionOpen && <div className="assumption-fields"><p>For a derived encoding, enter the assumption and its source. Fathom fetches that source and checks the value before building.</p><div className="assumption-row"><select aria-label="Assumption type" value={assumption.key} onChange={(event) => setAssumption({ ...assumption, key: event.target.value, unit: assumptionUnit(event.target.value) })}><option value="bulk_density_kg_m3">Bulk density</option><option value="energy_density_j_m3">Energy density</option><option value="unit_price">Unit price</option><option value="item_depth_m">Item depth</option><option value="note_denomination">Banknote denomination</option><option value="note_area_m2">Banknote area</option><option value="note_thickness_m">Banknote thickness</option></select><input type="number" min="0" step="any" value={assumption.value || ""} onChange={(event) => setAssumption({ ...assumption, value: Number(event.target.value) })} placeholder="Value" /><input value={assumption.unit} onChange={(event) => setAssumption({ ...assumption, unit: event.target.value })} placeholder="Unit" /></div><input value={assumption.note} onChange={(event) => setAssumption({ ...assumption, note: event.target.value })} placeholder="State the source-backed assumption in plain language" /><input type="url" value={assumption.sourceUrl} onChange={(event) => setAssumption({ ...assumption, sourceUrl: event.target.value })} placeholder="Optional source URL (defaults to the claim source)" aria-label="Assumption source URL" /></div>}

    {error && <div className="error-state" role="alert"><CircleHelp size={17} /><div><strong>{errorReason === "no_quantity" ? "We couldn’t find a number." : errorReason === "no_source" ? "This claim needs a source." : errorReason === "invalid_url" ? "Check the source URL." : "We couldn’t confirm this in the source."}</strong><span>{error}</span></div></div>}
    {analysis && <div className="verified-state" role="status">
      <div className="verified-title"><span className="verified-icon"><Check size={15} /></span><div><strong>Source checked</strong><span>The value appears in the fetched page.</span></div></div>
      <div className="verified-quantity"><span>{formatQuantity(analysis.quantity)}</span><small>{analysis.quantity.scope} · {analysis.quantity.dimension}</small></div>
      {analysis.sources.map((source) => <a className="verified-source" key={source.url} href={source.url} target="_blank" rel="noreferrer"><span className="source-favicon">{source.publisher.slice(0, 1).toUpperCase()}</span><span><strong>{source.title}</strong><small>{source.publisher}{source.quote ? ` · “${source.quote}”` : ""}</small></span><ExternalLink size={14} /></a>)}
      {metaphorOptions(analysis.quantity.dimension).length > 1 && <label className="field-label metaphor-select">Choose an encoding<select value={metaphor} onChange={(event) => setMetaphor(event.target.value as Metaphor)}>{metaphorOptions(analysis.quantity.dimension).map((option) => <option value={option} key={option}>{metaphorLabel(option)}</option>)}</select></label>}
      <button className="button-primary build-button" onClick={build} disabled={busy !== ""}>{busy === "build" ? <><LoaderCircle className="spin" size={16} /> Building your world</> : <>Build the world <MoveUpRight size={15} /></>}</button>
      <small className="verified-foot">The walk uses the sourced value and a fixed speed of 1.4 m/s.</small>
    </div>}
    <div className="trust-note"><ShieldCheck size={14} /><span>Nothing gets built from an unverified or missing source.</span></div>
  </div>;
}

function ManualFields({ manual, setManual }: { manual: ManualQuantity; setManual: (value: ManualQuantity) => void }) {
  return <div className="manual-fields"><div className="manual-grid">
    <label>Value<input type="number" min="0" step="any" value={manual.value || ""} onChange={(event) => setManual({ ...manual, value: Number(event.target.value) })} /></label>
    <label>Unit<input value={manual.unit} onChange={(event) => setManual({ ...manual, unit: event.target.value })} /></label>
    <label>Dimension<select value={manual.dimension} onChange={(event) => setManual({ ...manual, dimension: event.target.value as Quantity["dimension"] })}>{dimensions.map((dimension) => <option key={dimension}>{dimension}</option>)}</select></label>
    <label>Subject<input value={manual.subject} onChange={(event) => setManual({ ...manual, subject: event.target.value })} /></label>
    <label>Place or scope<input value={manual.scope} onChange={(event) => setManual({ ...manual, scope: event.target.value })} /></label>
    {manual.dimension === "proportion" && <><label>Numerator<input type="number" min="0" step="1" value={manual.numerator ?? ""} onChange={(event) => setManual({ ...manual, numerator: Number(event.target.value) })} /></label><label>Denominator<input type="number" min="1" step="1" value={manual.denominator ?? ""} onChange={(event) => setManual({ ...manual, denominator: Number(event.target.value) })} /></label></>}
  </div><p>Manual entry still requires the exact value to appear in the fetched source.</p></div>;
}

function WalkPage({ slug, navigate, onLegacyRedirect }: { slug: string; navigate: (path: string) => void; onLegacyRedirect: (id: string) => void }) {
  const [spec, setSpec] = useState<WorldSpec | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<WalkProgress>({ distanceM: 0, totalM: 0, elapsedSeconds: 0, counts: [], laneDistancesM: [], laneTotalsM: [], ended: false });
  const [finished, setFinished] = useState(false);
  const [ratePullbackPending, setRatePullbackPending] = useState(false);
  const [started, setStarted] = useState(false);
  const [entryMode, setEntryMode] = useState<"walk" | "rate">("walk");
  const [rateTimeScale, setRateTimeScale] = useState<1 | 60>(1);
  const [rateAboutOpen, setRateAboutOpen] = useState(() => !window.matchMedia("(max-width: 720px)").matches);
  const [altitudeOpen, setAltitudeOpen] = useState(false);
  const [altitudeM, setAltitudeM] = useState(1.7);
  const [guessDistanceM, setGuessDistanceM] = useState(50);
  const [guessRateAmount, setGuessRateAmount] = useState(10_000);
  const [shareCubePreview, setShareCubePreview] = useState<number | null>(null);
  const [runId, setRunId] = useState(0);
  const [droneFrame, setDroneFrame] = useState("");
  const [abandoned, setAbandoned] = useState(false);
  const [endTime, setEndTime] = useState(0);
  const [guided, setGuided] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [vignette, setVignette] = useState(true);
  const [avatarIndex, setAvatarIndex] = useState(initialAvatarIndex);
  const [avatarHeightM, setAvatarHeightM] = useState(initialAvatarHeight);
  const avatarLook = useMemo<AvatarLook>(() => ({ ...AVATAR_LOOKS[avatarIndex % AVATAR_LOOKS.length]!, heightM: avatarHeightM }), [avatarIndex, avatarHeightM]);
  const rateExperience = useMemo(() => spec ? getRateExperience(spec) : undefined, [spec]);
  const personalShare = useMemo(() => spec ? getPersonalShare(spec) : undefined, [spec]);
  const [notice, setNotice] = useState("");
  const [compareInput, setCompareInput] = useState(false);
  const compareDialogRef = useRef<HTMLDivElement>(null);
  const walkStageRef = useRef<HTMLDivElement>(null);
  const progressHandler = useCallback((next: WalkProgress) => setProgress(next), []);
  const endHandler = useCallback((seconds: number) => { exitFullscreenSafely(); setAltitudeOpen(false); setEndTime(seconds); setFinished(true); }, []);
  const canvasFailureHandler = useCallback(() => { exitFullscreenSafely(); setAbandoned(true); setEndTime(progress.elapsedSeconds); setFinished(true); }, [progress.elapsedSeconds]);
  const droneFrameHandler = useCallback((frame: string) => { setDroneFrame(frame); setRatePullbackPending(false); }, []);
  useEffect(() => {
    if (!started || finished) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [started, finished]);
  useEffect(() => {
    if (!altitudeOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setAltitudeOpen(false); };
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("keydown", escape); document.body.style.overflow = previousOverflow; };
  }, [altitudeOpen]);
  useEffect(() => { let active = true; fetchWorld(slug).then((result) => { if (active) {
    const value = result.spec;
    setSpec(value); setEntryMode(value.encoding.embodiment.mode === "stand_in_stream" ? "rate" : "walk"); document.title = value.claim.text + " — Fathom";
    if (result.wasRedirected) onLegacyRedirect(value.id);
    const description = formatQuantity(value.quantity) + ". " + value.quantity.scope + ". Walk at a fixed 1.4 m/s. " + value.encoding.scale.statement;
    setMetaTag("property", "og:title", value.claim.text + " — Fathom"); setMetaTag("property", "og:description", description);
    setMetaTag("name", "twitter:title", value.claim.text + " — Fathom"); setMetaTag("name", "twitter:description", description);
  } }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "World not found."); }); return () => { active = false; }; }, [slug, onLegacyRedirect]);
  useEffect(() => {
    if (!compareInput) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialog = compareDialogRef.current;
    const focusable = () => dialog?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? [];
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setCompareInput(false); return; }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0]?.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); previouslyFocused?.focus?.(); };
  }, [compareInput]);
  const specList = useMemo(() => spec ? [spec] : [], [spec]);
  const copyLink = async () => { if (!spec) return; await navigator.clipboard?.writeText(`${window.location.origin}/api/worlds/${encodeURIComponent(spec.id)}/share`); setNotice("Share link copied."); window.setTimeout(() => setNotice(""), 2200); };
  const remix = async (metaphor: Metaphor) => {
    if (!spec) return;
    try { const result = await request<{ slug: string }>(`/api/worlds/${spec.id}/remix`, { overrides: { metaphor } }); navigate(`/w/${result.slug}`); }
    catch (caught) { setNotice(caught instanceof Error ? caught.message : "Could not rebuild this encoding."); }
  };
  const remixAnchor = async (anchor: ReferenceObject) => {
    if (!spec) return;
    try { const result = await request<{ slug: string }>(`/api/worlds/${spec.id}/remix`, { overrides: { anchor } }); navigate(`/w/${result.slug}`); }
    catch (caught) { setNotice(caught instanceof Error ? caught.message : "Could not rebuild this anchor."); }
  };
  const enterWalk = () => {
    if (!spec) return;
    const stage = walkStageRef.current;
    if (stage && !document.fullscreenElement && document.fullscreenEnabled) void stage.requestFullscreen?.().catch(() => {});
    if (entryMode === "walk" && stage && !document.pointerLockElement) {
      try { void stage.requestPointerLock?.().catch(() => {}); } catch { /* The world remains turnable after clicking its canvas. */ }
    }
    void walkAudio.start(spec.encoding.embodiment.kitId, spec.encoding.embodiment.environmentId).catch(() => {});
    setStarted(true);
  };
  const walkAgain = () => {
    setProgress({ distanceM: 0, totalM: 0, elapsedSeconds: 0, counts: [], laneDistancesM: [], laneTotalsM: [], ended: false });
    setFinished(false); setRatePullbackPending(false); setAltitudeOpen(false); setAltitudeM(1.7); setEntryMode(spec?.encoding.embodiment.mode === "stand_in_stream" ? "rate" : "walk"); setAbandoned(false); setEndTime(0); setDroneFrame(""); setRunId((id) => id + 1);
  };
  const skip = () => { exitFullscreenSafely(); setAbandoned(true); setEndTime(progress.elapsedSeconds); setFinished(true); };

  if (error) return <main className="route-error"><div className="eyebrow">WORLD NOT AVAILABLE</div><h1>This world<br /><em>could not be found.</em></h1><p>{error}</p><button className="button-primary" onClick={() => navigate("/gallery")}>Browse the gallery <ArrowRight size={15} /></button></main>;
  if (!spec) return <Loading label="Loading sourced world" />;
  const rateMode = entryMode === "rate" && Boolean(rateExperience);
  const guessTarget = rateMode && rateExperience ? {
    label: "arrival", unit: rateExperience.amountUnit,
    actual: rateExperience.amountPerSecond * rateExperience.windowSeconds * rateTimeScale,
    question: `How much ${/plastic/i.test(`${spec.quantity.subject} ${spec.claim.text}`) ? "plastic" : spec.quantity.subject} arrives in ${rateTimeScale === 60 ? "30 source minutes" : "30 seconds"}?`
  } : getGuessTarget(spec);
  const activeGuess = rateMode ? guessRateAmount : guessDistanceM;
  const missingRate = missingRateAssumptions(spec);
  const missingShare = missingPersonalShareAssumptions(spec);
  const altitudeMaxM = getAltitudeMaximum(spec);

  return <main className={`${altitudeOpen ? "walk-page walk-finished walk-altitude-open" : finished ? "walk-page walk-finished" : started ? "walk-page walk-live" : "walk-page walk-threshold"}${ratePullbackPending ? " walk-observation-pullback" : ""}`}>
    <div className="walk-topline"><button className="back-link" onClick={() => navigate("/gallery")}><ArrowLeft size={15} /> Gallery</button><span className="world-id">WORLD / {spec.id.toUpperCase()}</span><button className="share-link" onClick={copyLink}><Share2 size={15} /> Share walk</button></div>
    <div className="walk-title-row"><div><div className="eyebrow"><span className="eyebrow-rule" /> A VERIFIED WORLD</div><h1>{spec.claim.text}</h1>{spec.integrity.parentSlug && <p className="remix-attribution">Remixed from <button onClick={() => navigate(`/w/${encodeURIComponent(spec.integrity.parentSlug!)}`)}>{spec.integrity.parentSlug}</button></p>}</div><div className="walk-title-meta"><span>{metaphorLabel(spec.encoding.metaphor)}</span><span>{spec.quantity.scope}</span></div></div>
    {!started && personalShare && <PersonalShare spec={spec} experience={personalShare} onSeeCube={setShareCubePreview} />}
    {import.meta.env.DEV && !started && missingRate.length > 0 && <div className="feature-diagnostic" role="status">Rate mode hidden: missing verified {missingRate.map((key) => <code key={key}>{key}</code>)}</div>}
    {import.meta.env.DEV && !started && missingShare.length > 0 && <div className="feature-diagnostic" role="status">Personal share panel hidden: missing verified {missingShare.map((key) => <code key={key}>{key}</code>)}</div>}
    <>
      <div className={`walk-stage ${started && rateMode ? "rate-observation-stage" : ""}`} ref={walkStageRef}>
      {!started ? <div className="threshold-card">
        <div className="threshold-copy"><div className="eyebrow"><span className="eyebrow-rule" /> {rateMode ? "BEFORE YOU WATCH" : "BEFORE THE WALK"}</div><h2>{rateMode ? <>Make a guess<br /><em>before you watch.</em></> : <>Make a guess<br /><em>before you go.</em></>}</h2><p>{guessTarget.question}</p><label htmlFor="guess-distance">Your estimate <strong>{rateMode ? formatRateAmount(guessRateAmount, guessTarget.unit) : `${guessDistanceM.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${guessTarget.unit}`}</strong></label><input id="guess-distance" type="range" min="0" max="5" step="0.01" value={Math.log10(activeGuess)} onChange={(event) => { const value = Math.min(100_000, Math.max(1, 10 ** Number(event.target.value))); rateMode ? setGuessRateAmount(value) : setGuessDistanceM(value); }} /><div className="guess-range"><span>1 {guessTarget.unit}</span><span>100,000 {guessTarget.unit}</span></div><label className="guess-number-label" htmlFor="guess-distance-number">Or type a value in {guessTarget.unit}</label><input id="guess-distance-number" className="guess-number" type="number" min="1" max="100000" step="any" value={activeGuess} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) rateMode ? setGuessRateAmount(Math.min(100_000, Math.max(1, value))) : setGuessDistanceM(Math.min(100_000, Math.max(1, value))); }} /><small>{rateMode ? "Your estimate stays in this browser session." : "The same range is used for every world. Your guess stays in this browser session."}</small></div>
        <div className="threshold-entry">
          {rateExperience && spec.encoding.embodiment.mode !== "stand_in_stream" && <div className="entry-mode-picker" role="group" aria-label="Choose how to experience this flow">
            <button className={entryMode === "walk" ? "selected" : ""} onClick={() => setEntryMode("walk")} aria-pressed={entryMode === "walk"}><Footprints size={14} /> Walk the full amount</button>
            <button className={entryMode === "rate" ? "selected" : ""} onClick={() => setEntryMode("rate")} aria-pressed={entryMode === "rate"}><Waves size={14} /> Stand and watch it arrive</button>
          </div>}
          {rateMode && rateExperience && <div className="rate-time-choice"><span>OBSERVE</span><button className={rateTimeScale === 1 ? "selected" : ""} onClick={() => setRateTimeScale(1)} aria-pressed={rateTimeScale === 1}>30 seconds · real time</button><button className={rateTimeScale === 60 ? "selected" : ""} onClick={() => setRateTimeScale(60)} aria-pressed={rateTimeScale === 60}>Time-lapse · ×60</button></div>}
          {entryMode === "walk" && spec.encoding.embodiment.mode === "wade" && <span className="gathering-note">If gathered in one place, this material becomes a waist-deep field. The visuals show that layout; the sourced volume sets its size.</span>}
          <p>{rateMode ? "Stand in one place. Each second of the source period becomes a measured batch around you." : spec.encoding.embodiment.mode === "stand_in_stream" ? "Stand in one place while the measured stream arrives at its source rate." : "Walk at a normal pace. You can’t run. That’s the point."}</p>
          <div className="avatar-choice">
            <label htmlFor="avatar-look">YOUR WALKER<select id="avatar-look" value={avatarIndex} onChange={(event) => { const value = Number(event.target.value); setAvatarIndex(value); try { localStorage.setItem("fathom-avatar-look", String(value)); } catch { /* Avatar preference remains local when storage is available. */ } }}>
              {["Jade · green outfit", "Clay · rust outfit", "Indigo · blue outfit", "Ochre · gold outfit"].map((label, index) => <option value={index} key={label}>{label}</option>)}
            </select></label>
            <label htmlFor="avatar-height">HEIGHT <strong>{avatarHeightM.toFixed(2)} m</strong><input id="avatar-height" type="range" min="1.4" max="2" step="0.01" value={avatarHeightM} onChange={(event) => { const value = Number(event.target.value); setAvatarHeightM(value); try { localStorage.setItem("fathom-avatar-height", String(value)); } catch { /* Avatar preference remains local when storage is available. */ } }} /></label>
          </div>
          <button className="button-primary" onClick={enterWalk}><Play size={15} /> {rateMode ? "Start the 30-second arrival" : "Enter the world"} <ArrowRight size={15} /></button><span>{rateMode ? "The default runs at source time; the ×60 setting keeps its time-lapse badge visible." : "Fullscreen and sound start with your gesture. Click or drag the world to look around."}</span></div>
      </div> : <>
      {finished && altitudeOpen ? <div className="altitude-hud"><span>POST-WALK CAMERA</span><strong>{altitudeM.toFixed(1)} m above ground</strong><small>The walk ended at 1.4 m/s. This view changes camera height only.</small></div> : rateMode && rateExperience ? <div className="hud-bar rate-hud">
        <div className="hud-metric rate-time-metric"><span>SOURCE TIME</span><strong>{formatTime(progress.distanceM)} <small>of {formatTime(rateExperience.windowSeconds * rateTimeScale)}</small></strong></div>
        <div className="hud-progress"><span style={{ width: `${progress.totalM ? Math.min(100, progress.distanceM / progress.totalM * 100) : 0}%` }} /></div>
        <div className="hud-metric rate-average-metric"><span>AVERAGE ARRIVAL</span><strong>{formatRateAmount(rateExperience.amountPerSecond, rateExperience.amountUnit)}<small> / s</small></strong></div>
        <div className="hud-metric counter-metric rate-counter-metric"><span>ACCUMULATED</span><strong>{formatRateAmount(progress.counts[0] ?? 0, rateExperience.amountUnit)}<small className="rate-arrived-word"> arrived</small></strong></div>
        <div className="scale-badge rate-view-meta"><span>TIME {rateTimeScale === 60 ? "×60" : "1:1"}</span><button className="rate-about-toggle" type="button" aria-expanded={rateAboutOpen} aria-controls="rate-about-panel" onClick={() => setRateAboutOpen((open) => !open)}>ⓘ About this view</button>
          {rateAboutOpen && <div className="rate-explanation" id="rate-about-panel"><strong>{rateExperience.visualStatement}</strong>
            {rateExperience.periodAssumption && <small>Rate basis: 365.25-day Julian year; this is an average, not a live measurement. <a href={spec.sources[rateExperience.periodAssumption.sourceIndex]?.url} target="_blank" rel="noreferrer">Source {rateExperience.periodAssumption.sourceIndex + 1}</a></small>}
            {rateExperience.densityAssumption && <small>Volume conversion: {rateExperience.densityAssumption.value.toLocaleString()} {rateExperience.densityAssumption.unit}. <a href={spec.sources[rateExperience.densityAssumption.sourceIndex]?.url} target="_blank" rel="noreferrer">Source {rateExperience.densityAssumption.sourceIndex + 1}</a></small>}
            <small>Walking speed remains fixed at 1.4 m/s; this observation stands still.</small>
            <small>{rateTimeScale === 60 ? "30 source minutes pass in 30 real seconds." : "Source time and real time pass together for 30 seconds."} This is a presentation window over the annual average.</small></div>}</div>
      </div> : <div className="hud-bar">
        <div className="hud-metric"><span>{spec.encoding.embodiment.mode === "stand_in_stream" ? "TIME IN STREAM" : "DISTANCE"}</span><strong>{spec.encoding.embodiment.mode === "stand_in_stream" ? `${formatTime(progress.distanceM)} / ${formatTime(progress.totalM || spec.walk.estimatedSeconds)}` : <>{progress.distanceM.toFixed(1)} <small>/ {(progress.totalM || spec.encoding.layout.pathLengthM).toFixed(1)} m</small></>}</strong></div>
        <div className="hud-progress"><span style={{ width: `${progress.totalM ? Math.min(100, progress.distanceM / progress.totalM * 100) : 0}%` }} /></div>
        <div className="hud-metric"><span>{spec.encoding.embodiment.mode === "stand_in_stream" ? "WINDOW" : "WALK TIME"}</span><strong>{formatTime(progress.elapsedSeconds)}</strong></div>
        <div className="hud-metric counter-metric"><span>{spec.readout.counterUnit.toUpperCase()} PASSED</span><strong>{formatCounter(progress.counts[0] ?? 0, spec)}</strong></div>
        <div className="scale-badge"><span>SCALE</span><strong>{spec.encoding.scale.statement}</strong>{spec.encoding.layout.solid && spec.encoding.scale.factor > 1 && !spec.encoding.scale.statement.includes("The wall is the right height") && <small>The wall is the right height; its footprint is squeezed to fit the walk.</small>}</div>
      </div>}
      <SourceChip spec={spec} />
      {guessTarget.label === "walk" && progress.distanceM >= guessDistanceM && <div className="guess-passed" role="status"><strong>YOUR GUESS</strong><span>{Math.max(0, progress.totalM - progress.distanceM).toFixed(1)} m remain in the walk</span></div>}
      <WalkErrorBoundary key={runId} onFailure={canvasFailureHandler} fallback={<div className="canvas-error" role="status"><strong>3D view stopped</strong><span>The sourced result and walk transcript are available below.</span></div>}><Suspense fallback={<div className="canvas-loading" role="status">Preparing the walk scene…</div>}><WalkCanvas specs={specList} avatarLook={avatarLook} observationElapsedSeconds={finished && rateMode ? endTime : undefined} guessDistanceM={guessTarget.label === "walk" ? guessDistanceM : undefined} rateExperience={rateMode ? rateExperience : undefined} streamTimeScale={rateTimeScale} onProgress={progressHandler} onEnd={endHandler} onDroneFrame={droneFrameHandler} onRevealStarted={() => { if (rateMode) setRatePullbackPending(true); }} guided={guided} setGuided={setGuided} vignette={vignette} setVignette={setVignette} onBack={() => navigate("/gallery")} active={!finished || altitudeOpen || ratePullbackPending} exploreAltitudeM={altitudeOpen ? altitudeM : undefined} altitudeMaxM={altitudeMaxM} onAltitudeChange={setAltitudeM} runId={runId} /></Suspense></WalkErrorBoundary>
      {finished && altitudeOpen && <AltitudeScrubber currentM={altitudeM} maxM={altitudeMaxM} benchmarks={altitudeBenchmarksFor(spec)} {...altitudeFieldSize(spec)} yearContext={Boolean(rateMode && spec.encoding.embodiment.mode === "wade")} semakauAreaM2={spec.assumptions.find((assumption) => assumption.key === "semakau_area_m2")?.value} crowdGroupSize={/people|person|population|resident|worker|student|visitor|hunger/i.test(`${spec.quantity.subject} ${spec.quantity.unit}`) ? spec.encoding.layout.itemsPerRendered : undefined} crowdDotCount={spec.encoding.layout.itemsRendered} onChange={setAltitudeM} onClose={() => setAltitudeOpen(false)} />}
      {!finished && <div className="live-skip"><span><span className="live-dot" />{rateMode ? `SOURCE RATE · ${rateTimeScale === 60 ? "TIME ×60" : "TIME 1:1"}` : "WALK SPEED · 1.4 M/S"}</span><button onClick={skip}>Skip to reveal <ArrowRight size={14} /></button></div>}
      </>}
      </div>
      {started && <AssumptionStrip specs={[spec]} />}
      {!started && !finished && <div className="walk-actions"><span><span className="live-dot" />{rateMode ? `SOURCE RATE · ${rateTimeScale === 60 ? "TIME ×60" : "TIME 1:1"}` : "WALK SPEED LOCKED AT 1.4 M/S"}</span></div>}
      {finished && <EndCard specs={[spec]} duration={endTime} distanceM={progress.distanceM} guessDistanceM={activeGuess} guessLabel={guessTarget.label} guessUnit={guessTarget.unit} guessActual={guessTarget.actual} droneFrame={droneFrame} abandoned={abandoned} rateExperience={rateMode ? rateExperience : undefined} personalShare={personalShare} rateTimeScale={rateTimeScale} onSeeCube={setShareCubePreview} onExploreAltitude={() => { setDroneFrame(""); setAltitudeM(1.7); setAltitudeOpen(true); }} onCompare={() => setCompareInput(true)} onWalkAgain={walkAgain} onWalkFullYear={() => {
        setProgress({ distanceM: 0, totalM: 0, elapsedSeconds: 0, counts: [], laneDistancesM: [], laneTotalsM: [], ended: false }); setFinished(false); setAltitudeOpen(false); setAltitudeM(1.7); setEntryMode("walk"); setAbandoned(false); setEndTime(0); setDroneFrame(""); setRunId((id) => id + 1); setStarted(true);
        const stage = walkStageRef.current; if (stage && !document.fullscreenElement && document.fullscreenEnabled) void stage.requestFullscreen?.().catch(() => {});
        if (stage && !document.pointerLockElement) { try { void stage.requestPointerLock?.().catch(() => {}); } catch { /* The full walk remains turnable from the canvas. */ } }
        void walkAudio.start(spec.encoding.embodiment.kitId, spec.encoding.embodiment.environmentId).catch(() => {});
      }} onRemix={remix} onAnchor={remixAnchor} navigate={navigate} />}
    </>
    <Transcript specs={[spec]} rateExperience={started && rateMode ? rateExperience : undefined} rateTimeScale={rateTimeScale} />
    {compareInput && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCompareInput(false); }}><div className="compare-modal" role="dialog" aria-modal="true" aria-labelledby="compare-dialog-title" ref={compareDialogRef}><button className="modal-close" aria-label="Close" onClick={() => setCompareInput(false)}>×</button><div className="eyebrow">TWO WORLDS, ONE SCALE</div><h2 id="compare-dialog-title">Compare this number<br /><em>with another.</em></h2><p>Add a second sourced claim. Both lanes will share one scale factor.</p><CreateForm navigate={navigate} onCreated={(other) => navigate(`/compare?left=${spec.id}&right=${other.id}`)} /></div></div>}
    {notice && <div className="toast" role="status">{notice}</div>}
    {shareCubePreview !== null && <div className="modal-backdrop share-cube-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShareCubePreview(null); }}><section className="share-cube-preview" role="dialog" aria-modal="true" aria-labelledby="share-cube-preview-title"><div className="share-cube-preview-heading"><div><span className="eyebrow">ONE YEAR · 1:1 VOLUME</span><h2 id="share-cube-preview-title">{shareCubePreview.toFixed(1)} m cube beside a person</h2><p>The cube and avatar share the same metre scale.</p></div><button className="modal-close" aria-label="Close cube view" onClick={() => setShareCubePreview(null)}>×</button></div><div className="share-cube-preview-canvas"><WalkErrorBoundary onFailure={() => {}} fallback={<div className="canvas-error" role="status">The 3D cube could not be rendered in this browser.</div>}><Suspense fallback={<div className="canvas-loading">Preparing the cube…</div>}><WalkCanvas specs={[spec]} shareCubeEdgeM={shareCubePreview} avatarLook={avatarLook} onProgress={() => {}} onEnd={() => {}} guided={guided} setGuided={setGuided} vignette={false} setVignette={setVignette} active runId={runId + 1000} /></Suspense></WalkErrorBoundary></div></section></div>}
  </main>;
}

function SourceChip({ spec }: { spec: WorldSpec }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!wrapRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const primary = spec.sources[0];
  return <div className="source-chip-wrap" ref={wrapRef}>
    <button className="source-chip" onClick={() => setOpen(!open)} aria-expanded={open}>
      <ShieldCheck size={15} /><span>VERIFIED SOURCE</span><strong>{primary?.publisher}</strong>
      {primary?.secondary && <em className="secondary-label">SECONDARY SOURCE</em>}
      <ChevronDown size={13} className={open ? "chevron-up" : ""} />
    </button>
    {open && <div className="source-popover">{spec.sources.map((source) => <a href={source.url} target="_blank" rel="noreferrer" key={source.url}><strong>{source.title}</strong><span>{source.publisher}{source.secondary ? " · Secondary source" : ""} · Retrieved {source.retrieved}</span>{source.quote && <q>{source.quote}</q>}<ExternalLink size={14} /></a>)}</div>}
  </div>;
}

function PersonalShare({ spec, experience, onSeeCube }: { spec: WorldSpec; experience: NonNullable<ReturnType<typeof getPersonalShare>>; onSeeCube?: (edgeM: number) => void }) {
  const [step, setStep] = useState<"person" | "household" | "singapore">("person");
  const values = {
    person: { label: "ONE PERSON", mass: experience.personKg, volume: experience.personM3, edge: experience.personCubeEdgeM, count: "1 person", note: "An equal-share illustration: the national annual total divided evenly across Singapore's total population." },
    household: { label: "AVERAGE RESIDENT HOUSEHOLD", mass: experience.householdKg, volume: experience.householdM3, edge: experience.householdCubeEdgeM, count: `${experience.householdSize.toFixed(2)} people`, note: "The national per-person average multiplied by the average resident household size; not a measured household waste total." },
    singapore: { label: "SINGAPORE · ONE YEAR", mass: experience.totalKg, volume: experience.totalM3, edge: experience.totalCubeEdgeM, count: "6,036,900 people", note: `At ${experience.depthM.toFixed(1)} m depth, the same volume would cover ${experience.totalFootprintKm2.toFixed(1)} km² — about ${experience.semakauCount.toFixed(1)} Semakau Landfill areas.` }
  }[step];
  const pixelsPerMetre = Math.min(105 / 1.72, 116 / values.edge);
  const cubeSize = Math.max(1, values.edge * pixelsPerMetre);
  const personHeight = 1.72 * pixelsPerMetre;
  const amount = formatRateAmount(values.mass, "kg");
  const sourceLink = (key: string, label: string) => {
    const assumption = experience.assumptions[key as keyof typeof experience.assumptions];
    const source = assumption && spec.sources[assumption.sourceIndex];
    return source ? <a href={source.url} target="_blank" rel="noreferrer">{label}<ExternalLink size={11} /></a> : null;
  };
  return <section className="personal-share" aria-labelledby="personal-share-title">
    <div className="personal-share-heading"><div><div className="eyebrow"><span className="eyebrow-rule" /> YOUR SHARE, THEN THE CROWD</div><h2 id="personal-share-title">Start with one person.<br /><em>Then multiply.</em></h2></div><p>National annual plastic divided evenly by population. This is an illustrative average, not a claim about what any person or household actually throws away.</p></div>
    <div className="share-stepper" role="group" aria-label="Choose a scale">
      <button className={step === "person" ? "selected" : ""} onClick={() => setStep("person")} aria-pressed={step === "person"}><span>01</span> One person</button>
      <button className={step === "household" ? "selected" : ""} onClick={() => setStep("household")} aria-pressed={step === "household"}><span>02</span> Average household</button>
      <button className={step === "singapore" ? "selected" : ""} onClick={() => setStep("singapore")} aria-pressed={step === "singapore"}><span>03</span> Singapore</button>
    </div>
    <div className="share-reading">
      <div className="share-pile-figure" aria-label={`Illustrative cube with an edge of ${values.edge.toFixed(2)} metres beside a human-scale marker`}>
        <div className={`share-person-mark ${personHeight < 8 ? "share-person-dot" : ""}`} style={{ "--person-height": `${personHeight}px` } as CSSProperties} aria-label="A 1.72 metre person at the cube's foot"><i /><b /><span /></div>
        <div className="share-cube" style={{ "--cube-size": `${cubeSize}px` } as CSSProperties}><i /><b /><span /></div>
        <small>{values.edge.toFixed(2)} m cube edge</small>
      </div>
      <div className="share-stat"><span>{values.label} · {values.count}</span><strong>{amount}</strong><small>{values.volume.toLocaleString(undefined, { maximumFractionDigits: 2 })} m³ of loose plastic volume · {spec.quantity.scope}</small><p>{values.note}</p>
        {step === "singapore" && <div className="share-footprint"><strong>{experience.totalFootprintKm2.toFixed(1)} km² at {experience.depthM.toFixed(1)} m deep</strong><span>≈ {experience.semakauCount.toFixed(1)} × Semakau Landfill</span></div>}
        {step === "singapore" && <p className="share-walk-time">Walking one edge takes <strong>2 min 35 sec</strong> at 1.4 m/s.</p>}
        {step === "singapore" && onSeeCube && <button className="share-cube-cta" onClick={() => onSeeCube(values.edge)}>See this cube in the world <ArrowRight size={14} /></button>}
      </div>
    </div>
    <div className="share-sources" aria-label="Sources for the equal-share calculation">
      {sourceLink("population", "Population in Brief · 6.04m")}
      {sourceLink("householdSize", "SingStat · 3.09 people per household")}
      {sourceLink("density", "Bulk density · 90 kg/m³")}
      {sourceLink("landfillArea", "MSE · Semakau 350 ha")}
    </div>
    <small className="share-caveat">The household step applies a resident-household average size to a total-population per-person mean. Shapes are volume-equivalent cubes; the card graphic is clamped to fit, so read the labelled edge for the measurement.</small>
  </section>;
}

function altitudeSliderValue(value: number, max: number) {
  return Math.round(Math.log(value / 1.7) / Math.log(max / 1.7) * 1_000);
}
function altitudeFromSlider(value: number, max: number) {
  return 1.7 * (max / 1.7) ** (value / 1_000);
}
function AltitudeScrubber({ currentM, maxM, benchmarks, widthM, depthM, yearContext, semakauAreaM2, crowdGroupSize, crowdDotCount, onChange, onClose }: { currentM: number; maxM: number; benchmarks: AltitudeBenchmark[]; widthM: number; depthM: number; yearContext: boolean; semakauAreaM2?: number; crowdGroupSize?: number; crowdDotCount: number; onChange: (value: number) => void; onClose: () => void }) {
  const passed = benchmarks.filter((benchmark) => benchmark.value <= currentM).at(-1);
  const next = benchmarks.find((benchmark) => benchmark.value > currentM);
  const dialogRef = useRef<HTMLElement>(null);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    const focusable = () => dialog?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled])') ?? [];
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0]?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, []);
  return <section className="altitude-scrubber" role="dialog" aria-modal="true" aria-labelledby="altitude-title" ref={dialogRef}>
    <div className="altitude-scrubber-top"><div><span>AFTER THE WALK</span><h2 id="altitude-title">{yearContext ? "Rise to compare the observed pile with one year." : "Rise until the edge appears."}</h2></div><button className="altitude-close" onClick={onClose} aria-label="Close altitude view">×</button></div>
    <label htmlFor="altitude-slider">CAMERA HEIGHT <strong>{currentM.toLocaleString(undefined, { maximumFractionDigits: 1 })} m</strong></label>
    <input id="altitude-slider" type="range" min="0" max="1000" step="1" value={altitudeSliderValue(currentM, maxM)} onChange={(event) => onChange(altitudeFromSlider(Number(event.target.value), maxM))} />
    <div className="altitude-range-labels"><span>1.7 m · standing view</span><span>High enough to see the whole field</span></div>
    <button className="altitude-details-toggle" aria-expanded={mobileDetailsOpen} onClick={() => setMobileDetailsOpen(!mobileDetailsOpen)}>{mobileDetailsOpen ? "Hide height guides" : "Height guides and notes"}</button>
    <div className={`altitude-extras ${mobileDetailsOpen ? "mobile-open" : ""}`}>
      <div className="altitude-landmark-status">{currentM >= maxM * 0.98 ? <span><strong>THE WHOLE FIELD IS IN VIEW</strong></span> : passed ? <span>ABOVE <strong>{passed.label} · {passed.value} m</strong></span> : <span>BELOW THE FIRST HEIGHT GUIDE</span>}{next && currentM < maxM * 0.98 && <span>NEXT <strong>{next.label} · {next.value} m</strong></span>}</div>
      <div className="altitude-benchmarks"><span>LANDMARK HEIGHTS</span>{benchmarks.map((benchmark) => <button key={benchmark.value} onClick={() => onChange(Math.min(maxM, benchmark.value))}><strong>{benchmark.value} m</strong><span>{benchmark.label}</span></button>)}</div>
      <div className="altitude-citations">{benchmarks.map((benchmark) => <span key={`${benchmark.value}-citation`}>{benchmark.note} · {benchmark.sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label} <ExternalLink size={11} /></a>)}</span>)}</div>
      {semakauAreaM2 && currentM >= maxM * 0.98 && <p className="altitude-full-readout">The field spans {(widthM / 1_000).toFixed(1)} km, about {(widthM / 200).toFixed(0)}× the height of Marina Bay Sands. The outlined comparison is Semakau Landfill ({(semakauAreaM2 / 1_000_000).toFixed(1)} km²), drawn at the same area scale.</p>}
      <p>Drag the slider or pinch out to rise on a touchscreen. A small pulsing ring marks where your walk ended; the avatar and height guides stay in the scene. The walk itself remains at 1.4 m/s.</p>
    </div>
    {crowdGroupSize !== undefined && <small className="altitude-dot-note">● = {formatDotPopulation(crowdGroupSize)} people · {crowdDotCount} dots</small>}
  </section>;
}

function formatDotPopulation(value: number) {
  return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)} million` : value.toLocaleString();
}

function getAltitudeMaximum(spec: WorldSpec) {
  const footprint = spec.encoding.embodiment.footprint;
  const extent = Math.max(footprint?.widthM ?? 0, footprint?.depthM ?? 0, spec.encoding.layout.pathLengthM);
  const semakau = spec.assumptions.find((assumption) => assumption.key === "semakau_area_m2");
  const fullExtent = Math.max(extent, semakau ? Math.sqrt(semakau.value) : 0);
  return Math.max(200, fullExtent * 1.2);
}

function assumptionEvidenceText(assumption: WorldSpec["assumptions"][number]) {
  return assumption.sourceValue !== undefined && assumption.sourceUnit
    ? `Source value: ${assumption.sourceValue.toLocaleString()} ${assumption.sourceUnit} → ${assumption.value.toLocaleString()} ${assumption.unit}. `
    : "";
}

function AssumptionStrip({ specs }: { specs: WorldSpec[] }) {
  const assumptions = specs.flatMap((spec, lane) => spec.assumptions.map((assumption, index) => ({ spec, assumption, lane, index })));
  if (!assumptions.length) return null;
  return <section className="assumption-strip" aria-label="Sourced conversion assumptions"><strong>CONVERSION ASSUMPTIONS</strong><ul>{assumptions.map(({ spec, assumption, lane, index }) => <li key={`${spec.id}-${index}`}><span>{specs.length > 1 ? `Lane ${lane + 1}: ` : ""}{assumptionEvidenceText(assumption)}{assumption.note}</span><a href={spec.sources[assumption.sourceIndex]?.url} target="_blank" rel="noreferrer">Source {assumption.sourceIndex + 1} <ExternalLink size={12} /></a></li>)}</ul></section>;
}

function EndCard({ specs, duration, distanceM, guessDistanceM, guessLabel, guessUnit, guessActual, droneFrame, abandoned, rateExperience, personalShare, rateTimeScale, onExploreAltitude, onCompare, onWalkAgain, onWalkFullYear, onSeeCube, onRemix, onAnchor, navigate }: { specs: WorldSpec[]; duration: number; distanceM: number; guessDistanceM: number; guessLabel: string; guessUnit: string; guessActual: number; droneFrame: string; abandoned: boolean; rateExperience?: RateExperience; personalShare?: NonNullable<ReturnType<typeof getPersonalShare>>; rateTimeScale: 1 | 60; onExploreAltitude: () => void; onCompare: () => void; onWalkAgain: () => void; onWalkFullYear: () => void; onSeeCube: (edgeM: number) => void; onRemix: (metaphor: Metaphor) => void; onAnchor: (anchor: ReferenceObject) => void; navigate: (path: string) => void }) {
  const spec = specs[0]!;
  const estimated = formatMeasure(guessDistanceM, guessUnit);
  const actual = formatMeasure(guessActual, guessUnit);
  const qty = spec.quantity;
  const arrived = rateExperience ? rateExperience.amountPerSecond * duration : 0;
  const rateCubeEdge = rateExperience?.volumePerSecond ? Math.cbrt(rateExperience.volumePerSecond * duration) : undefined;
  const rateGuess = rateExperience ? formatRateAmount(guessDistanceM, guessUnit) : undefined;
  const rateActual = rateExperience ? formatRateAmount(arrived, rateExperience.amountUnit) : undefined;
  const observationTitle = rateTimeScale === 60 ? "30 SOURCE-MINUTES AT ×60" : "30 SECONDS AT SOURCE RATE";
  const [anchor, setAnchor] = useState<ReferenceObject>(spec.encoding.referenceObjects.find((item) => item !== "human") ?? "human");
  return <section className="end-card">
    <div className="end-card-label"><span className="end-mark"><Check size={16} /></span>{rateExperience ? `OBSERVATION COMPLETE · ${observationTitle}` : abandoned ? "WALK ENDED EARLY" : "WALK COMPLETE"}<span className="fine-rule" /></div>
    {abandoned && <p className="abandoned-note">Walk not completed. The measurement below remains the full sourced quantity.</p>}
    {droneFrame && <figure className="drone-reveal"><img src={droneFrame} alt={rateExperience ? "Plastic batches gathered beside a person for scale" : "Pull-back view showing the whole walkable world from above"} /><figcaption>{rateExperience ? `THE FULL ARRIVAL · ${rateActual}${rateCubeEdge ? ` · ${formatCubeApproximation(rateCubeEdge)}` : ""}` : `THE WHOLE WALK · ${spec.encoding.scale.statement}`}</figcaption></figure>}
    {rateExperience ? <div className="guess-result"><span className="detail-title">YOUR ARRIVAL ESTIMATE</span><strong>You guessed {rateGuess}. {rateActual} arrived{rateCubeEdge ? ` — ${formatCubeApproximation(rateCubeEdge)}.` : "."} {formatEstimateComparison(guessDistanceM, arrived, "amount")}</strong></div>
      : <div className="guess-result"><span className="detail-title">YOUR GUESS, BESIDE THE SOURCED {guessLabel.toUpperCase()}</span><strong>You estimated {estimated.value} {estimated.unit}. The {guessLabel} is {actual.value} {actual.unit}. {formatEstimateComparison(guessDistanceM, guessActual, guessLabel)}</strong></div>}
    <div className="end-main"><div><div className="eyebrow">THE NUMBER, IN FULL</div><h2>{formatQuantity(qty)}</h2><p>{qty.scope}</p></div><div className="end-time"><span>{rateExperience ? "SOURCE TIME OBSERVED" : abandoned ? "TIME BEFORE SKIP" : spec.encoding.embodiment.mode === "stand_in_stream" ? "TIME IN STREAM" : "TIME WALKED"}</span><strong>{formatTime(duration)}</strong><small>{rateExperience ? `Stood still · ${rateTimeScale === 60 ? "time ×60" : "1:1 real time"} · average source rate` : spec.encoding.embodiment.mode === "stand_in_stream" ? "Stood still while items arrived at the sourced rate." : `${distanceM.toFixed(1)} m covered · 1.4 m/s`}</small></div></div>
    {rateExperience && <div className="rate-end-readout"><span>ARRIVED DURING THE OBSERVATION</span><strong>{rateActual}</strong><small>{rateCubeEdge ? `Volume equivalent at the sourced density: ${formatCubeApproximation(rateCubeEdge)}. ` : ""}{rateTimeScale === 60 ? "30 source minutes elapsed in 30 wall-clock seconds." : "30 source seconds elapsed in 30 wall-clock seconds."}</small></div>}
    {personalShare && <PersonalShare spec={spec} experience={personalShare} onSeeCube={onSeeCube} />}
    <div className="end-detail-grid"><div><span className="detail-title">WHY THIS SHAPE</span><p>{spec.integrity.encoderChoiceNote}</p></div><div><span className="detail-title">{rateExperience ? "A PERSON BESIDE THE ARRIVAL" : "YOUR BODY AS THE RULER"}</span><p>{rateExperience ? "The mound grows one source-minute at a time; its shape shows the accumulated volume converted at the sourced density." : `${embodimentDescription(spec)} ${spec.encoding.scale.statement}`}</p></div></div>
    <div className="assumptions-list"><span className="detail-title">ASSUMPTIONS USED</span>{spec.assumptions.length ? spec.assumptions.map((assumption, index) => <p key={`${assumption.key}-${index}`}>{assumptionEvidenceText(assumption)}{assumption.note} <a href={spec.sources[assumption.sourceIndex]?.url} target="_blank" rel="noreferrer">Source {assumption.sourceIndex + 1}</a></p>) : <p>No conversions were needed.</p>}</div>
    <div className="end-sources"><span className="detail-title">SOURCES</span>{spec.sources.map((source, index) => <a href={source.url} target="_blank" rel="noreferrer" key={source.url}><span>{String(index + 1).padStart(2, "0")}</span><strong>{source.title}</strong><small>{source.publisher}{source.secondary ? " · Secondary source" : ""} · {source.retrieved}</small><ExternalLink size={14} /></a>)}</div>
    {spec.integrity.alternatives.length > 0 && <div className="alternatives"><span className="detail-title">OTHER CANDIDATES THE ENCODER CONSIDERED</span>{spec.integrity.alternatives.map((alternative) => { const canRebuild = canRebuildAlternative(spec, alternative.metaphor); return <button disabled={!canRebuild} title={canRebuild ? `Rebuild as ${metaphorLabel(alternative.metaphor)}` : alternative.whyNot} key={alternative.metaphor} onClick={() => canRebuild && onRemix(alternative.metaphor)}><strong>{canRebuild ? `Rebuild as ${metaphorLabel(alternative.metaphor)}` : metaphorLabel(alternative.metaphor)}</strong><span>{alternative.whyNot}</span>{canRebuild && <ArrowRight size={15} />}</button>; })}</div>}
    {spec.integrity.anchorIsEditable && <div className="anchor-remix"><label htmlFor="anchor-select">CHANGE COMPARISON ANCHOR<select id="anchor-select" value={anchor} onChange={(event) => setAnchor(event.target.value as ReferenceObject)}>{referenceOptions.map((item) => <option value={item} key={item}>{referenceLabel(item)}</option>)}</select></label><button className="button-secondary" onClick={() => onAnchor(anchor)}>Republish with this anchor <ArrowRight size={14} /></button></div>}
    <div className="end-actions"><button className="button-primary" onClick={onExploreAltitude}><Eye size={15} /> Explore altitude</button>{rateExperience ? <><button className="button-primary" onClick={onWalkFullYear}>Now walk the full year <ArrowRight size={15} /></button><button className="button-secondary" onClick={onWalkAgain}>Observe again <ArrowRight size={15} /></button></> : <button className="button-secondary" onClick={onWalkAgain}>Walk again <ArrowRight size={15} /></button>}<button className="button-secondary" onClick={onCompare}>Compare with… <ArrowRight size={15} /></button><button className="button-secondary" onClick={() => navigate("/gallery")}>Explore the gallery <Map size={15} /></button></div>
  </section>;
}

function Transcript({ specs, rateExperience, rateTimeScale = 1 }: { specs: WorldSpec[]; rateExperience?: RateExperience; rateTimeScale?: 1 | 60 }) {
  return <section className="transcript-section" aria-label="Text transcript">
    <div className="transcript-heading"><div><div className="eyebrow"><AudioLines size={14} /> ALSO AVAILABLE IN TEXT</div><h2>Walk transcript</h2></div><span>AN ACCESSIBLE RECORD OF THIS WORLD</span></div>
    {specs.map((spec, worldIndex) => <article className="transcript-world" key={spec.id}><h3>{specs.length > 1 ? `Lane ${worldIndex + 1}: ` : ""}{spec.claim.text}</h3><dl><div><dt>Source</dt><dd>{spec.sources.map((source) => <span key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} ({source.publisher})</a>{source.quote ? ` — ${source.quote}` : ""}</span>)}</dd></div><div><dt>Encoding</dt><dd>{metaphorLabel(spec.encoding.metaphor)}. {spec.integrity.encoderChoiceNote} Scale: {spec.encoding.scale.statement}</dd></div><div><dt>Embodiment</dt><dd>{embodimentDescription(spec)}</dd></div>{spec.assumptions.length > 0 && <div><dt>Assumptions</dt><dd><ul>{spec.assumptions.map((assumption, index) => <li key={`${assumption.key}-${index}`}>{assumptionEvidenceText(assumption)}{assumption.note} (source {assumption.sourceIndex + 1})</li>)}</ul></dd></div>}<div><dt>{rateExperience ? "Rate observation" : spec.encoding.embodiment.mode === "stand_in_stream" ? "Observation window" : "Walk"}</dt><dd>{rateExperience ? `${formatTime(rateExperience.windowSeconds)} standing still; average arrival ${formatRateAmount(rateExperience.amountPerSecond, rateExperience.amountUnit)} per second${rateExperience.sourcePeriodSeconds ? `, derived from a ${formatTime(rateExperience.sourcePeriodSeconds)} annual period` : " from the sourced rate"}. ${rateTimeScale === 60 ? "Time-lapse runs at ×60." : "Source time and wall time run 1:1."} ${rateExperience.visualStatement}` : spec.encoding.embodiment.mode === "stand_in_stream" ? `${formatTime(spec.walk.estimatedSeconds)} standing in place while the source-rate items arrive.` : `${spec.encoding.layout.pathLengthM.toFixed(1)} metres at 1.4 metres per second; about ${formatTime(spec.walk.estimatedSeconds)}.`} {spec.encoding.layout.shortWalkReason ?? ""}</dd></div><div><dt>Milestones</dt><dd>{spec.walk.milestones.length ? <ol>{spec.walk.milestones.map((milestone, index) => <li key={`${milestone.atMetres}-${index}`}>{milestone.atMetres.toFixed(1)} m — {milestone.label}</li>)}</ol> : "Start line, continuous walk, end line."}</dd></div><div><dt>End card</dt><dd>{formatQuantity(spec.quantity)} · {spec.quantity.scope}. If material is gathered in one place to make its size visible, that layout choice is listed above. The sources, assumptions, encoding choice, and alternatives are listed here.</dd></div></dl></article>)}
  </section>;
}

function ComparePage({ route, navigate }: { route: Route; navigate: (path: string) => void }) {
  const leftSlug = route.query.get("left") ?? ""; const rightSlug = route.query.get("right") ?? "";
  const [comparison, setComparison] = useState<ComparePayload | null>(null); const [error, setError] = useState("");
  const [progress, setProgress] = useState<WalkProgress>({ distanceM: 0, totalM: 0, elapsedSeconds: 0, counts: [], laneDistancesM: [], laneTotalsM: [], ended: false }); const [finished, setFinished] = useState(false); const [duration, setDuration] = useState(0); const [abandoned, setAbandoned] = useState(false);
  const [guided, setGuided] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches); const [vignette, setVignette] = useState(true);
  const [started, setStarted] = useState(false); const [runId, setRunId] = useState(0); const [guessWinner, setGuessWinner] = useState<1 | 2 | null>(null); const [droneFrame, setDroneFrame] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);
  const progressHandler = useCallback((next: WalkProgress) => setProgress(next), []);
  const endHandler = useCallback((seconds: number) => { exitFullscreenSafely(); setDuration(seconds); setFinished(true); }, []);
  const canvasFailureHandler = useCallback(() => { exitFullscreenSafely(); setAbandoned(true); setDuration(progress.elapsedSeconds); setFinished(true); }, [progress.elapsedSeconds]);
  useEffect(() => {
    if (!leftSlug || !rightSlug) return;
    let active = true;
    request<ComparePayload>(`/api/compare?left=${encodeURIComponent(leftSlug)}&right=${encodeURIComponent(rightSlug)}`).then((value) => { if (active) setComparison(value); }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "These worlds cannot share a scale."); });
    return () => { active = false; };
  }, [leftSlug, rightSlug]);
  useEffect(() => {
    if (!started || finished) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [started, finished]);
  if (!leftSlug || !rightSlug) return <main className="route-error"><h1>Choose two worlds<br /><em>to compare.</em></h1><p>Start in the gallery and select two worlds with a shared, source-backed scale.</p><button className="button-primary" onClick={() => navigate("/gallery")}>Open the gallery <ArrowRight size={14} /></button></main>;
  if (error) return <main className="route-error"><h1>These worlds<br /><em>can’t be compared.</em></h1><p>{error}</p><button className="button-primary" onClick={() => navigate("/gallery")}>Choose another pair <ArrowRight size={14} /></button></main>;
  if (!comparison) return <Loading label="Checking the shared scale" />;
  const specs = comparison.specs;
  const ratio = comparison.metric.lane2 / comparison.metric.lane1;
  const winner: 1 | 2 | 0 = Math.abs(ratio - 1) < 1e-9 ? 0 : ratio > 1 ? 2 : 1;
  const ratioText = ratio >= 1
    ? `Lane 2 is ${ratio.toLocaleString(undefined, { maximumSignificantDigits: 5 })}× Lane 1.`
    : `Lane 1 is ${(1 / ratio).toLocaleString(undefined, { maximumSignificantDigits: 5 })}× Lane 2.`;
  const resultTitle = winner === 0 ? "A tie" : comparison.metric.label === "volume" ? `Lane ${winner} holds more volume` : `Lane ${winner} represents more ${comparison.metric.label}`;
  const scaleLabel = comparison.scaleKind === "linear"
    ? specs[0]!.encoding.scale.statement
    : comparison.scaleKind === "time"
    ? `1 m = ${comparison.commonScale.toLocaleString(undefined, { maximumSignificantDigits: 5 })} years in both lanes`
      : `${comparison.commonScale.toLocaleString(undefined, { maximumSignificantDigits: 5 })} items per marker in both lanes`;
  const enterRace = () => {
    const stage = stageRef.current;
    if (stage && !document.fullscreenElement && document.fullscreenEnabled) void stage.requestFullscreen?.().catch(() => {});
    void walkAudio.start(specs[0]!.encoding.embodiment.kitId, specs[0]!.encoding.embodiment.environmentId).catch(() => {});
    setStarted(true);
  };
  const skipRace = () => { exitFullscreenSafely(); setAbandoned(true); setDuration(progress.elapsedSeconds); setFinished(true); };
  const walkAgain = () => {
    setProgress({ distanceM: 0, totalM: 0, elapsedSeconds: 0, counts: [], laneDistancesM: [], laneTotalsM: [], ended: false });
    setFinished(false); setAbandoned(false); setDuration(0); setDroneFrame(""); setRunId((id) => id + 1);
  };
  return <main className={`walk-page comparison-page${started && !finished ? " compare-live" : ""}${finished ? " compare-finished" : ""}`}>
    <div className="walk-topline"><button className="back-link" onClick={() => navigate(`/w/${leftSlug}`)}><ArrowLeft size={15} /> First world</button><span className="world-id">COMPARISON / SAME SCALE</span><button className="share-link" onClick={() => navigator.clipboard?.writeText(window.location.href)}><Share2 size={15} /> Share comparison</button></div>
    <div className="compare-heading"><div className="eyebrow"><span className="eyebrow-rule" /> WALK BETWEEN TWO CLAIMS</div><h1>Two quantities.<br /><em>One shared scale.</em></h1><p>Before the shared-scale walk, which lane do you think represents more {comparison.metric.label}? Choose a lane, then see how the full quantities compare.</p></div>
    <AssumptionStrip specs={specs} />
    <div className="compare-stage" ref={stageRef}>
      {!started ? <div className="compare-threshold">
        <div className="eyebrow"><span className="eyebrow-rule" /> BEFORE THE RACE</div><h2>Which number<br /><em>will stretch farther?</em></h2><p>Choose the lane you think will represent the larger sourced quantity. Both worlds will move at the same walking pace.</p>
        <div className="compare-lane-labels race-choices">{specs.map((spec, index) => <button type="button" className={guessWinner === index + 1 ? "selected" : ""} aria-pressed={guessWinner === index + 1} key={spec.id} onClick={() => setGuessWinner((index + 1) as 1 | 2)}><span>LANE 0{index + 1} · YOUR PICK</span><strong>{spec.claim.text}</strong><small>{spec.sources[0]?.publisher}</small></button>)}</div>
        <div className="shared-scale"><ShieldCheck size={15} /><strong>{scaleLabel}</strong><span>{comparison.notice ?? "Both lanes use the same comparison rule."}</span></div>
        <button className="button-primary race-start" disabled={!guessWinner} onClick={enterRace}><Play size={15} /> Start the race <ArrowRight size={15} /></button>
      </div> : <>
        <div className="dual-hud"><div><span>LANE 01 / PASSED</span><strong>{formatCounter(progress.counts[0] ?? 0, specs[0]!)}</strong><small>{(progress.laneDistancesM[0] ?? 0).toFixed(1)} / {(progress.laneTotalsM[0] ?? specs[0]!.encoding.layout.pathLengthM).toFixed(1)} m</small></div><div className="dual-distance"><span>SHARED WALK</span><strong>{progress.distanceM.toFixed(1)} / {progress.totalM ? progress.totalM.toFixed(1) : "—"} m</strong><span>TIME · {formatTime(progress.elapsedSeconds)}</span></div><div><span>LANE 02 / PASSED</span><strong>{formatCounter(progress.counts[1] ?? 0, specs[1]!)}</strong><small>{(progress.laneDistancesM[1] ?? 0).toFixed(1)} / {(progress.laneTotalsM[1] ?? specs[1]!.encoding.layout.pathLengthM).toFixed(1)} m</small></div></div>
        <div className="compare-live-lanes">{specs.map((spec, index) => <div key={spec.id}><span>LANE 0{index + 1}</span><strong>{spec.claim.text}</strong></div>)}</div>
        <div className="shared-scale compare-live-scale"><ShieldCheck size={15} /><strong>{scaleLabel}</strong></div>
        <WalkErrorBoundary key={runId} onFailure={canvasFailureHandler} fallback={<div className="canvas-error" role="status"><strong>3D view stopped</strong><span>The comparison result and transcripts are available below.</span></div>}><Suspense fallback={<div className="canvas-loading" role="status">Preparing the shared walk scene…</div>}><WalkCanvas specs={specs} onProgress={progressHandler} onEnd={endHandler} onDroneFrame={setDroneFrame} guided={guided} setGuided={setGuided} vignette={vignette} setVignette={setVignette} active={!finished} runId={runId} /></Suspense></WalkErrorBoundary>
        {!finished && <div className="walk-actions"><span><span className="live-dot" /> SHARED WALK SPEED · 1.4 M/S</span><button onClick={skipRace}>Skip to reveal <ArrowRight size={14} /></button></div>}
      </>}
    </div>
    {finished && <div className="comparison-result"><div className="eyebrow">{abandoned ? "RACE ENDED EARLY" : "RACE COMPLETE"} · {formatTime(duration)} · {progress.distanceM.toFixed(1)} m covered</div>{abandoned && <p className="abandoned-note">The race ended early. The comparison below still uses the complete sourced quantities.</p>}{droneFrame && <figure className="drone-reveal"><img src={droneFrame} alt="Pull-back view showing both complete comparison lanes" /><figcaption>BOTH WORLDS · {scaleLabel}</figcaption></figure>}<h2>{resultTitle}</h2><p>{guessWinner ? guessWinner === winner ? "Your pick was right. " : `You picked Lane ${guessWinner}. ` : ""}{ratioText} Ratio of sourced {comparison.metric.label} values, computed in {comparison.metric.unit}.</p><button className="button-primary" onClick={walkAgain}>Race again <ArrowRight size={14} /></button><button className="button-secondary" onClick={() => navigate("/gallery")}>Explore more worlds <Map size={14} /></button></div>}
    <Transcript specs={specs} />
  </main>;
}

function GalleryPage({ route, navigate }: { route: Route; navigate: (path: string) => void }) {
  const [dimension, setDimension] = useState(route.query.get("dimension") ?? ""); const [items, setItems] = useState<GalleryItem[]>([]); const [error, setError] = useState(""); const [loading, setLoading] = useState(true); const [compareMode, setCompareMode] = useState(false); const [compareFrom, setCompareFrom] = useState<GalleryItem | null>(null);
  useEffect(() => { setDimension(route.query.get("dimension") ?? ""); }, [route.query]);
  useEffect(() => { let active = true; setLoading(true); request<{ worlds: GalleryItem[] }>(`/api/worlds${dimension ? `?dimension=${dimension}` : ""}`).then((result) => { if (active) setItems(result.worlds); }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Gallery unavailable."); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [dimension]);
  const openWorld = (item: GalleryItem) => {
    if (!compareMode) { navigate(`/w/${item.id}`); return; }
    if (!compareFrom) { setCompareFrom(item); return; }
    if (compareFrom.id === item.id) { setCompareFrom(null); return; }
    navigate(`/compare?left=${encodeURIComponent(compareFrom.id)}&right=${encodeURIComponent(item.id)}`);
  };
  const toggleCompare = () => { setCompareMode((enabled) => !enabled); setCompareFrom(null); };
  return <main className="gallery-page"><div className="gallery-intro"><div className="eyebrow"><span className="eyebrow-rule" /> THE FIELD NOTES</div><h1>A growing atlas<br /><em>of magnitude.</em></h1><p>Each world is built from a claim with a verified source. Pick one, then take the time to walk it.</p><button className="button-primary" onClick={() => navigate("/#create")}>Create a world <ArrowUpRight size={15} /></button><div className="gallery-coordinate">FATHOM INDEX / 00—∞</div></div><div className="gallery-filter"><span><SlidersHorizontal size={14} /> FILTER BY DIMENSION</span><select value={dimension} onChange={(event) => { const next = event.target.value; setDimension(next); setCompareFrom(null); navigate(next ? "/gallery?dimension=" + encodeURIComponent(next) : "/gallery"); }}><option value="">All dimensions</option>{dimensions.map((item) => <option key={item}>{item}</option>)}</select><span className="result-count">{loading ? "…" : `${items.length} ${items.length === 1 ? "world" : "worlds"}`}</span><button className={`compare-toggle ${compareMode ? "active" : ""}`} onClick={toggleCompare} aria-pressed={compareMode}>{compareMode ? "Cancel compare" : "Compare worlds"}</button></div>
    {compareMode && <div className="gallery-compare-status" role="status">{compareFrom ? <>First world selected: <strong>{formatQuantity(compareFrom.quantity)}</strong>. Choose a second world to start the shared-scale walk.</> : "Choose a first world, then a second one. Both will appear at a shared scale."}</div>}
    {error && <div className="error-state"><CircleHelp size={17} /><span>{error}</span></div>}
    {loading ? <Loading label="Opening the atlas" /> : items.length ? <div className="gallery-grid">{items.map((item, index) => { const isSelected = compareFrom?.id === item.id; return <button disabled={compareMode && isSelected} className={`world-card card-tone-${index % 4} ${isSelected ? "compare-selected" : ""}`} key={item.id} onClick={() => openWorld(item)} aria-label={compareMode ? `${isSelected ? "First world selected" : compareFrom ? "Compare with" : "Select for comparison"}: ${formatQuantity(item.quantity)}` : `Walk: ${formatQuantity(item.quantity)}`}><span className="card-number">{String(index + 1).padStart(2, "0")} / {item.quantity.dimension.toUpperCase()}{compareMode && <span className="card-compare-label">{isSelected ? "FIRST WORLD" : compareFrom ? "COMPARE" : "SELECT"}</span>}</span><WorldCardArt variant={index % 4} metaphor={item.metaphor} people={/people|person|population|resident|worker|student|visitor/i.test(item.quantity.subject + " " + item.quantity.unit)} /><div className="world-card-copy"><span className="card-metaphor">{metaphorLabel(item.metaphor)}</span><h2>{formatQuantity(item.quantity)}</h2><p>{item.quantity.scope}{item.parentSlug && <span className="card-lineage">Remixed from {item.parentSlug}</span>}</p><div><span>{item.sources[0]?.publisher}</span><ArrowUpRight size={15} /></div></div></button>; })}</div> : <div className="gallery-empty"><div className="empty-orbit"><Footprints size={28} /></div><div className="eyebrow">A PLACE FOR SOURCED NUMBERS</div><h2>The atlas is waiting<br /><em>for its first walk.</em></h2><p>No published worlds match this filter yet. Build one from a claim and its source to begin the collection.</p><button className="button-primary" onClick={() => navigate("/#create")}>Build the first world <ArrowRight size={14} /></button></div>}
    <footer className="site-footer"><Brand /><span>Every pin on this map has a source.</span><button onClick={() => navigate("/#create")}>Add a world <Plus size={14} /></button></footer></main>;
}

function WorldCardArt({ variant, metaphor, people }: { variant: number; metaphor: Metaphor; people: boolean }) {
  const count = metaphor === "count_file" || metaphor === "money_equivalence";
  const crowd = metaphor === "proportion_crowd" || people;
  const stream = metaphor === "rate_stream";
  return <div className={"world-card-art art-variant-" + variant} aria-hidden="true">
    <div className="card-sun" /><div className="card-ridge ridge-one" /><div className="card-ridge ridge-two" /><div className="card-road" />
    {count && !crowd && <div className="card-dots">{Array.from({ length: 28 }, (_, i) => <i key={i} />)}</div>}
    {crowd && <div className="card-people">{Array.from({ length: 14 }, (_, i) => <i className={i % 5 === 1 ? "marked" : ""} key={i} />)}</div>}
    {(metaphor === "volume_solid" || metaphor === "money_physical") && <div className="card-solid" />}
    {metaphor === "area_ground" && <div className="card-plane" />}
    {stream && <div className="card-stream">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div>}
    <span className="art-north">N ↑</span>
  </div>;
}

function Loading({ label }: { label: string }) { return <main className="loading-state"><span className="loading-orbit"><LoaderCircle className="spin" size={25} /></span><span>{label}</span></main>; }
function Brand() { return <span className="brand brand-static"><span className="brand-mark"><span /><span /><span /><span /></span><span>fathom</span></span>; }
function getGuessTarget(spec: WorldSpec) {
  const claim = `“${spec.claim.text}”`;
  if (spec.encoding.embodiment.mode === "wade") {
    const width = spec.encoding.embodiment.footprint?.widthM ?? spec.encoding.layout.solid?.widthM ?? 0;
    return { label: "square width", unit: "m", actual: width, question: `If ${claim} were gathered in one place and spread waist-deep, how wide would the square be?` };
  }
  if (spec.encoding.embodiment.mode === "stand_in_stream") return { label: spec.readout.counterUnit, unit: spec.readout.counterUnit, actual: spec.encoding.layout.itemsRepresented, question: `How many ${spec.readout.counterUnit} will arrive during the ${formatTime(spec.walk.estimatedSeconds)} observation window?` };
  if (spec.encoding.layout.solid) return { label: "height", unit: "m", actual: spec.encoding.layout.solid.heightM, question: `How tall is the solid representing ${claim} above its displayed footprint?` };
  if (spec.encoding.metaphor === "area_ground") {
    return { label: "side length", unit: "m", actual: Math.sqrt(spec.quantity.siValue) / spec.encoding.scale.factor, question: `How long is one side of the square representing ${claim}?` };
  }
  if (spec.quantity.dimension === "count") {
    const countSubject = /hunger/i.test(spec.quantity.subject + " " + spec.claim.text) ? "the people affected by hunger"
      : /visitor/i.test(spec.quantity.subject + " " + spec.quantity.unit) ? "the visitors to this place"
        : `a line of ${formatQuantity(spec.quantity)}`;
    return { label: "walk", unit: "m", actual: spec.encoding.layout.pathLengthM, question: `How far would you walk alongside ${countSubject}?` };
  }
  const question = spec.quantity.dimension === "duration"
    ? `How far would you walk as the timeline in ${claim} unfolds?`
    : `How far would you walk through the world built from ${claim}?`;
  return { label: "walk", unit: "m", actual: spec.encoding.layout.pathLengthM, question };
}

function formatQuantity(quantity: Quantity) {
  let value = quantity.value.toLocaleString(undefined, { maximumSignificantDigits: 8 });
  let unit = displayUnit(quantity.unit);
  const massDisplay = quantity.dimension === "mass" ? formatMassDisplay(quantity.value, quantity.unit) : undefined;
  if (massDisplay) {
    value = massDisplay.value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    unit = massDisplay.unit;
  }
  let subject = quantity.subject
    .replace(/\b(?:19|20)\d{2}\b/g, "")
    .replace(/\b(?:Grand Canyon National Park|Grand Canyon|Colorado River|Yellowstone National Park|Yellowstone|Arizona|Singapore|Paris|worldwide|global|world|United States|United Kingdom)\b/gi, " ")
    .replace(/\b(?:generated|affected|affect|produced|was|were|is|are|has|had|lived|living|in|on|at|during|for|across|of|the|a|an|to|from|by|as|with|its|course|established|approximately|about|volume|length|area|amount|quantity)\b/gi, " ")
    .replace(/[,:;()]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/\bend up\b/gi, "reaching").replace(/\breaching ocean\b/gi, "reaching the ocean");
  const place = quantity.scope.replace(/,?\s*(?:as of )?(?:19|20)\d{2}\b/gi, "").replace(/\b(?:National Park|Arizona)\b/gi, "").trim();
  if (!subject) subject = ({ count: quantity.unit, mass: "material", volume: "volume", area: "land area", length: "distance", duration: "duration", money: "amount", rate: quantity.unit.split("/")[0] ?? "events", proportion: "share", energy: "energy" } as Record<Quantity["dimension"], string>)[quantity.dimension];
  if (quantity.dimension === "area" && subject === "land") subject = "land area";
  if (quantity.dimension === "duration" && place) subject = `${place}${/Colorado River|Grand Canyon/i.test(place) ? " carving" : " duration"}`;
  else if (place && /^(?:volume|land area|distance|duration|carving)$/i.test(subject)) subject = place + " " + subject;
  if (subject.toLowerCase() === quantity.unit.toLowerCase() || unit.toLowerCase().includes(subject.toLowerCase())) subject = "";
  if (quantity.dimension === "proportion" && quantity.numerator !== undefined && quantity.denominator !== undefined && quantity.unit.toLowerCase() !== "percent") {
    return quantity.numerator.toLocaleString() + " of " + quantity.denominator.toLocaleString() + " " + unit + (subject ? " — " + subject : "");
  }
  if (quantity.dimension === "proportion" && unit === "%") return value + "% " + (subject || "of the total");
  return value + " " + unit + (subject ? " — " + subject : "");
}
function displayUnit(unit: string) {
  return ({ tonnes: "t", tonne: "t", "cubic metres": "m³", "cubic meters": "m³", "square kilometres": "km²", "square kilometers": "km²", kilometres: "km", kilometers: "km", "square metres": "m²", "square meters": "m²" } as Record<string, string>)[unit.toLowerCase()] ?? unit;
}

function formatCounter(value: number, spec: WorldSpec) {
  if (spec.quantity.dimension === "proportion" && spec.quantity.unit.toLowerCase() === "percent") {
    return Math.min(spec.quantity.siValue * 100, value).toLocaleString(undefined, { maximumFractionDigits: 6 }) + " of 100 percentage points";
  }
  if (spec.quantity.dimension === "proportion") {
    return Math.min(spec.quantity.numerator ?? 0, value).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " of " + (spec.quantity.denominator ?? 0).toLocaleString();
  }
  if (spec.readout.counterUnit === "days of material") return formatMaterialDays(value);
  return value.toLocaleString(undefined, { maximumSignificantDigits: 5 });
}
function formatTime(seconds: number) { const total = Math.max(0, Math.floor(seconds)); return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`; }
function setMetaTag(attribute: "name" | "property", key: string, value: string) {
  let meta = document.querySelector<HTMLMetaElement>('meta[' + attribute + '="' + key + '"]');
  if (!meta) { meta = document.createElement("meta"); meta.setAttribute(attribute, key); document.head.appendChild(meta); }
  meta.setAttribute("content", value);
}
function assumptionUnit(key: string) { return ({ bulk_density_kg_m3: "kg/m³", energy_density_j_m3: "J/m³", unit_price: "USD / item", item_depth_m: "m", note_denomination: "USD", note_area_m2: "m²", note_thickness_m: "m" } as Record<string, string>)[key] ?? ""; }
function metaphorLabel(metaphor: Metaphor) { return ({ count_file: "Count file", volume_solid: "Volume solid", area_ground: "Area ground", length_direct: "Direct length", duration_corridor: "Duration corridor", money_physical: "Physical money", money_equivalence: "Money equivalence", rate_stream: "Rate stream", proportion_crowd: "Proportion crowd" })[metaphor]; }
function embodimentDescription(spec: WorldSpec) {
  const embodiment = spec.encoding.embodiment;
  const kitId = embodiment.kitId.replace(/[_-]+/g, " ").toLowerCase();
  const kit = /\bplastic mixed\b/.test(kitId) ? "mixed plastic" : kitId;
  if (embodiment.mode === "wade") return `You wade ${embodiment.depthM === 1 ? "waist-deep through" : `through ${embodiment.depthM ?? 0} metres of`} ${kit}. The field gathers the sourced quantity in one place.`;
  if (embodiment.mode === "aisle") return `You walk an aisle through ${kit}; grouped figures keep large counts legible.`;
  if (embodiment.mode === "cross_field") return `You cross a ${kit} field against its area and pitch grid.`;
  if (embodiment.mode === "walk_alongside") return `You walk beside ${kit}, with its encoded height kept visible.`;
  if (embodiment.mode === "stand_in_stream") return `You stand in ${kit} as the measured stream arrives.`;
  if (embodiment.mode === "timeline") return `You walk beside a ${kit} timeline and its duration markers.`;
  return `You walk through ${kit} at a fixed 1.4 metres per second.`;
}
function referenceLabel(reference: ReferenceObject) { return ({ human: "Human", door: "Door", bus: "Bus", hdb_flat: "HDB flat", basketball_court: "Basketball court", football_pitch: "Football pitch", shipping_container: "Shipping container", olympic_pool: "Olympic pool" })[reference]; }
function defaultMetaphor(dimension: Quantity["dimension"]): Metaphor { return ({ count: "count_file", mass: "volume_solid", volume: "volume_solid", area: "area_ground", length: "length_direct", duration: "duration_corridor", money: "money_physical", rate: "rate_stream", proportion: "proportion_crowd", energy: "volume_solid" } as const)[dimension]; }
function metaphorOptions(dimension: Quantity["dimension"]): Metaphor[] { return dimension === "money" ? ["money_physical", "money_equivalence"] : [defaultMetaphor(dimension)]; }
function canRebuildAlternative(spec: WorldSpec, metaphor: Metaphor) {
  if (spec.quantity.dimension !== "money") return false;
  const keys = new Set(spec.assumptions.map((assumption) => assumption.key));
  return metaphor === "money_physical"
    ? ["note_denomination", "note_area_m2", "note_thickness_m"].every((key) => keys.has(key))
    : metaphor === "money_equivalence" && keys.has("unit_price") && keys.has("item_depth_m");
}
