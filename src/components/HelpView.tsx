import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckSquare,
  ChevronRight,
  FileDown,
  Info,
  ListChecks,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import {
  HELP_CATEGORIES,
  HELP_TOPICS,
  HelpTopic,
  searchHelpTopics,
} from '../constants/helpTopics';
import { COMPANY_INFO, EXCEL_THEMES } from '../constants/themes';
import type { CompanyProfile } from '../types/procurement';
import { exportInstructionsManualPdf } from '../utils/instructionsPdf';

// Real screenshots bundled with the app (inlined in the offline packages). Missing files are skipped.
const SHOTS = import.meta.glob('../assets/help/*.jpg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

function shotUrl(name?: string): string | undefined {
  if (!name) return undefined;
  const key = Object.keys(SHOTS).find((k) => k.endsWith(`/${name}`));
  return key ? SHOTS[key] : undefined;
}

interface HelpViewProps {
  initialTopicId: string;
  returnLabel: string;
  onBack: () => void;
  accentColor: string;
  accentText: string;
  company?: CompanyProfile;
  onNotify?: (msg: string) => void;
}

export const HelpView: React.FC<HelpViewProps> = ({
  initialTopicId,
  returnLabel,
  onBack,
  accentColor,
  accentText,
  company,
  onNotify,
}) => {
  const [selectedId, setSelectedId] = useState(initialTopicId);
  const [query, setQuery] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const handleDownloadManual = async () => {
    setDownloadingPdf(true);
    try {
      const profile: CompanyProfile = company ?? {
        ...COMPANY_INFO,
        logoDataUrl: '',
        endUsers: [],
        endUserAddresses: {},
      };
      const filename = await exportInstructionsManualPdf(profile, {
        ...EXCEL_THEMES.v1,
        primary: accentColor,
        primaryText: accentText,
      });
      onNotify?.(`Downloaded How-To Manual PDF: ${filename}`);
    } catch {
      onNotify?.('Could not generate How-To Manual PDF. Please try again.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const topics = useMemo(() => searchHelpTopics(query), [query]);
  const topic: HelpTopic = HELP_TOPICS.find((t) => t.id === selectedId) ?? HELP_TOPICS[0];

  const groupedTopics = useMemo(() => {
    return HELP_CATEGORIES.map((category) => ({
      category,
      items: topics.filter((t) => t.category === category),
    })).filter((g) => g.items.length > 0);
  }, [topics]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to {returnLabel}</span>
        </button>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => setSelectedId('editing-print')}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Shortcuts, Copy-Paste &amp; Zoom
          </button>
          <button
            type="button"
            onClick={() => setSelectedId('pricecalc')}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            VAT, Freight &amp; Inland Formulas
          </button>
          <button
            type="button"
            onClick={() => setSelectedId('changing')}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Unlock &amp; Amend Issued Docs
          </button>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadManual}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <FileDown className="w-3.5 h-3.5 text-red-700" />
            <span>{downloadingPdf ? 'Preparing...' : 'Download Manual (PDF)'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 items-start">
        {/* Topic index */}
        <aside className="rounded-lg border border-slate-200 bg-white p-3 space-y-3 lg:sticky lg:top-20 max-h-[calc(100vh-7rem)] overflow-y-auto">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symptom, button, formula..."
              className="w-full min-h-[40px] rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>

          {groupedTopics.length === 0 ? (
            <p className="px-3 py-3 text-xs text-slate-500">
              No topic matches "{query}". Try fewer words (e.g. VAT, zoom, copy, carton, LAN, PDF).
            </p>
          ) : (
            <div className="space-y-4">
              {groupedTopics.map((group) => (
                <div key={group.category} className="space-y-1">
                  <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {group.category}
                  </div>
                  <ul className="space-y-1">
                    {group.items.map((t) => {
                      const active = t.id === topic.id;
                      return (
                        <li key={t.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(t.id)}
                            className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium cursor-pointer min-h-[38px] ${
                              active ? '' : 'text-slate-700 hover:bg-slate-100'
                            }`}
                            style={
                              active
                                ? { backgroundColor: accentColor, color: accentText }
                                : undefined
                            }
                          >
                            <span className="leading-snug">{t.title}</span>
                            <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* Topic content */}
        <article className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-6 min-w-0">
          <header className="space-y-2 pb-4 border-b border-slate-100">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {topic.category}
            </div>
            <h2 className="text-lg font-bold text-slate-900">{topic.title}</h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{topic.summary}</p>
          </header>

          {/* When to use & data flow */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-700">
            <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div className="space-y-0.5 leading-relaxed">
              <span className="font-semibold text-slate-900">When to use &amp; how data flows: </span>
              <span>{topic.whenToUse}</span>
            </div>
          </div>

          {topic.id.startsWith('doc-') && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <span>
                Already issued? Totals are frozen until unlocked with the admin password and saved as a logged revision.
              </span>
              <button
                type="button"
                onClick={() => setSelectedId('changing')}
                className="font-semibold underline cursor-pointer whitespace-nowrap"
              >
                How to unlock and amend
              </button>
            </div>
          )}

          {/* Screenshots */}
          {topic.shots.map((shot) => {
            const src = shotUrl(shot.file);
            if (!src) return null;
            return (
              <figure key={shot.file} className="space-y-2">
                <button
                  type="button"
                  onClick={() => setZoom(src)}
                  className="block w-full cursor-zoom-in"
                  aria-label="Enlarge screenshot"
                >
                  <img
                    src={src}
                    alt={shot.caption}
                    className="w-full rounded-md border border-slate-200 shadow-xs"
                  />
                </button>
                <figcaption className="text-[11px] text-slate-500">
                  {shot.caption} (tap image to enlarge)
                </figcaption>
              </figure>
            );
          })}

          {/* Step-by-step instructions */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ListChecks className="w-4 h-4 text-slate-600" />
              <span>Step-by-Step Instructions</span>
            </h3>
            <ol className="space-y-2.5">
              {topic.steps.map((s, i) => (
                <li
                  key={i}
                  className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-800 leading-relaxed"
                >
                  <span
                    className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-bold shrink-0 mt-0.5"
                    style={{ backgroundColor: accentColor, color: accentText }}
                  >
                    {i + 1}
                  </span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* Rules, formulas & shortcuts */}
          {topic.rules && topic.rules.length > 0 && (
            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <BookOpen className="w-4 h-4 text-slate-600" />
                <span>How It Works · Rules, Formulas &amp; Shortcuts</span>
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {topic.rules.map((r, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-1.5"
                  >
                    <div className="text-xs font-semibold text-slate-900">{r.title}</div>
                    <p className="text-xs text-slate-600 leading-relaxed">{r.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Checklist */}
          {topic.checklist && topic.checklist.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckSquare className="w-4 h-4 text-slate-600" />
                <span>Before You Continue / Issue</span>
              </h3>
              <ul className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-2 text-xs text-slate-700">
                {topic.checklist.map((c, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="text-slate-400 font-mono-tabular">☐</span>
                    <span className="leading-relaxed">{c}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Troubleshooting */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Wrench className="w-4 h-4 text-slate-600" />
              <span>Troubleshooting &amp; Common Fixes</span>
            </h3>
            <div className="space-y-3">
              {topic.problems.map((p, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-slate-200 p-4 text-xs space-y-2 bg-white"
                >
                  <div className="flex items-start gap-2 font-semibold text-slate-900">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>{p.symptom}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed pl-5">
                    <span className="font-semibold text-slate-700">Why it happens: </span>
                    {p.cause}
                  </p>
                  <p className="text-slate-800 leading-relaxed pl-5">
                    <span className="font-semibold text-emerald-700">How to fix: </span>
                    {p.fix}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </article>
      </div>

      {zoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4"
          onClick={() => setZoom(null)}
        >
          <button
            type="button"
            className="absolute top-4 right-4 rounded-full bg-white p-2 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
          <img src={zoom} alt="Screenshot" className="max-h-full max-w-full rounded-md" />
        </div>
      )}
    </div>
  );
};
