import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  BookOpen,
  Check,
  CheckSquare,
  Copy,
  Layers,
  ListChecks,
  Search,
  Sparkles,
  Square,
  TrendingUp,
  Vote,
} from 'lucide-react';
import type { ChatRichWidget } from '../types/transmission';

export const RichMarkdownRenderer: React.FC<{ content: string }> = ({ content }) => {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopy = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 1600);
  };

  return (
    <div className="space-y-2 text-[13.5px] leading-relaxed text-slate-100 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-cyan-200/90">{children}</em>,
          ul: ({ children }) => <ul className="space-y-1 pl-4 list-disc marker:text-cyan-400">{children}</ul>,
          ol: ({ children }) => <ol className="space-y-1 pl-5 list-decimal marker:text-cyan-400">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          h1: ({ children }) => <h3 className="text-base font-semibold text-white pt-1">{children}</h3>,
          h2: ({ children }) => <h4 className="text-sm font-semibold text-cyan-200 pt-1">{children}</h4>,
          h3: ({ children }) => <h5 className="text-xs font-semibold uppercase tracking-wider text-cyan-300 pt-1">{children}</h5>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-cyan-500/70 pl-3 py-0.5 text-slate-300 bg-cyan-950/20">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto border border-slate-800 bg-[#05080f]">
              <table className="w-full text-xs font-mono border-collapse">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-[#0b1220] text-cyan-300">{children}</thead>,
          th: ({ children }) => (
            <th className="text-left px-2.5 py-1.5 border-b border-slate-800 font-semibold">{children}</th>
          ),
          td: ({ children }) => (
            <td className="px-2.5 py-1.5 border-b border-slate-800/60 text-slate-200">{children}</td>
          ),
          code: ({ className, children, ...props }) => {
            const raw = String(children ?? '').replace(/\n$/, '');
            const isBlock = Boolean(className) || raw.includes('\n');
            if (!isBlock) {
              return (
                <code
                  className="px-1.5 py-0.5 text-[12px] font-mono bg-[#05080f] border border-slate-700/80 text-cyan-300"
                  {...props}
                >
                  {children}
                </code>
              );
            }
            const lang = className?.replace(/^language-/, '') || 'code';
            return (
              <div className="border border-slate-800 bg-[#05080f] overflow-hidden my-1.5">
                <div className="flex items-center justify-between px-2.5 py-1 border-b border-slate-800 bg-[#0a101d] text-[10px] font-mono text-slate-400">
                  <span className="uppercase">{lang}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(raw)}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-cyan-300 cursor-pointer"
                  >
                    {copiedCode === raw ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        Skopiowano
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Kopiuj
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-2.5 text-[11.5px] font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap">
                  <code>{raw}</code>
                </pre>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export const RechartsInteractiveWidget: React.FC<{
  widget: Extract<ChatRichWidget, { kind: 'chart' }>;
}> = ({ widget }) => {
  const [chartMode, setChartMode] = useState<'area' | 'line' | 'bar'>(
    widget.chartType === 'bar' ? 'bar' : 'area'
  );

  const chartData = useMemo(() => {
    const primary = widget.series[0];
    if (!primary) return [];
    return primary.points.map((pt, idx) => {
      const row: Record<string, string | number> = { label: pt.label };
      widget.series.forEach((s) => {
        row[s.label] = s.points[idx]?.value ?? 0;
      });
      return row;
    });
  }, [widget.series]);

  return (
    <div
      data-testid="chat-recharts-widget"
      className="border border-slate-800 bg-[#070a11] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
            <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
            <span>{widget.title}</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400">{widget.subtitle}</div>
        </div>
        <div className="flex items-center gap-1 text-[11px] font-mono">
          {(
            [
              { id: 'area', label: 'Obszar' },
              { id: 'line', label: 'Linia' },
              { id: 'bar', label: 'Słupki' },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setChartMode(mode.id)}
              className={`px-2 py-0.5 border cursor-pointer transition-colors ${
                chartMode === mode.id
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-slate-200'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      <div className="w-full h-48">
        <ResponsiveContainer width="100%" height="100%">
          {chartMode === 'bar' ? (
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090d16',
                  borderColor: '#334155',
                  fontSize: '11px',
                  fontFamily: 'monospace',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', fontFamily: 'monospace' }} />
              {widget.series.map((s) => (
                <Bar key={s.label} dataKey={s.label} fill={s.color} radius={[2, 2, 0, 0]} />
              ))}
            </BarChart>
          ) : chartMode === 'line' ? (
            <LineChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090d16',
                  borderColor: '#334155',
                  fontSize: '11px',
                  fontFamily: 'monospace',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', fontFamily: 'monospace' }} />
              {widget.series.map((s) => (
                <Line
                  key={s.label}
                  type="monotone"
                  dataKey={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </LineChart>
          ) : (
            <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 10 }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090d16',
                  borderColor: '#334155',
                  fontSize: '11px',
                  fontFamily: 'monospace',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', fontFamily: 'monospace' }} />
              {widget.series.map((s) => (
                <Area
                  key={s.label}
                  type="monotone"
                  dataKey={s.label}
                  stroke={s.color}
                  fill={s.color}
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
              ))}
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export const InteractiveTabsWidget: React.FC<{
  widget: Extract<ChatRichWidget, { kind: 'interactive-tabs' }>;
}> = ({ widget }) => {
  const [activeTabId, setActiveTabId] = useState(widget.tabs[0]?.id ?? '');
  const activeTab = widget.tabs.find((t) => t.id === activeTabId) ?? widget.tabs[0];

  return (
    <div
      data-testid="chat-interactive-tabs"
      className="border border-cyan-500/35 bg-[#070b13] p-3.5 space-y-3"
    >
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-200">
          <Layers className="w-3.5 h-3.5 text-cyan-400" />
          <span>{widget.title}</span>
        </div>
        {widget.subtitle && <div className="text-[11px] font-mono text-slate-400">{widget.subtitle}</div>}
      </div>

      <div role="tablist" aria-label={widget.title} className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-2">
        {widget.tabs.map((tab) => {
          const isSelected = tab.id === activeTab?.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveTabId(tab.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono border cursor-pointer transition-colors ${
                isSelected
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100'
                  : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge && (
                <span className="text-[10px] px-1 py-0.2 bg-slate-900 border border-slate-700 text-cyan-300">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab && (
        <div role="tabpanel" className="space-y-2.5 text-xs text-slate-200">
          <RichMarkdownRenderer content={activeTab.content} />
          {activeTab.highlights && activeTab.highlights.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
              {activeTab.highlights.map((h, i) => (
                <div
                  key={`${activeTab.id}-h-${i}`}
                  className="border border-slate-800 bg-[#0b111e] px-2.5 py-1.5 font-mono text-[11px] text-emerald-200 flex items-start gap-1.5"
                >
                  <Sparkles className="w-3 h-3 text-cyan-400 shrink-0 mt-0.5" />
                  <span>{h}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const InteractivePollWidget: React.FC<{
  widget: Extract<ChatRichWidget, { kind: 'interactive-poll' }>;
}> = ({ widget }) => {
  const [votesById, setVotesById] = useState<Record<string, number>>(() =>
    Object.fromEntries(widget.options.map((o) => [o.id, o.votes]))
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const totalVotes = Object.values(votesById).reduce((acc, n) => acc + n, 0);

  const handleVote = (optionId: string) => {
    setVotesById((prev) => {
      const next = { ...prev };
      if (selectedId && next[selectedId] > 0) {
        next[selectedId] -= 1;
      }
      next[optionId] = (next[optionId] ?? 0) + 1;
      return next;
    });
    setSelectedId(optionId);
  };

  return (
    <div
      data-testid="chat-interactive-poll"
      className="border border-violet-500/35 bg-[#090914] p-3.5 space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-200">
            <Vote className="w-3.5 h-3.5 text-violet-400" />
            <span>{widget.question}</span>
          </div>
          {widget.subtitle && <div className="text-[11px] font-mono text-slate-400">{widget.subtitle}</div>}
        </div>
        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
          {totalVotes} głosów
        </span>
      </div>

      <div className="space-y-1.5">
        {widget.options.map((opt) => {
          const count = votesById[opt.id] ?? 0;
          const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
          const isPicked = selectedId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleVote(opt.id)}
              className={`w-full text-left border px-3 py-2 transition-colors cursor-pointer ${
                isPicked
                  ? 'border-violet-400 bg-violet-500/15'
                  : 'border-slate-800 bg-[#0d101c] hover:border-violet-500/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={isPicked ? 'text-white font-semibold' : 'text-slate-200'}>
                  {opt.label}
                </span>
                <span className="font-mono text-[11px] text-violet-300 tabular-nums shrink-0">
                  {pct}% ({count})
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${isPicked ? 'bg-violet-400' : 'bg-cyan-500/70'}`}
                  style={{ width: `${Math.max(2, pct)}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const InteractiveChecklistWidget: React.FC<{
  widget: Extract<ChatRichWidget, { kind: 'interactive-checklist' }>;
}> = ({ widget }) => {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(widget.items.map((item) => [item.id, item.checked]))
  );

  const completedCount = Object.values(checkedMap).filter(Boolean).length;
  const pct = widget.items.length > 0 ? Math.round((completedCount / widget.items.length) * 100) : 0;

  return (
    <div
      data-testid="chat-interactive-checklist"
      className="border border-emerald-500/35 bg-[#070e0c] p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
            <ListChecks className="w-3.5 h-3.5 text-emerald-400" />
            <span>{widget.title}</span>
          </div>
          {widget.subtitle && <div className="text-[11px] font-mono text-slate-400">{widget.subtitle}</div>}
        </div>
        <span className="text-[11px] font-mono text-emerald-300 tabular-nums">
          {completedCount}/{widget.items.length} ({pct}%)
        </span>
      </div>

      <div className="w-full h-1.5 bg-slate-800 overflow-hidden">
        <div className="h-full bg-emerald-400 transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>

      <div className="space-y-1.5">
        {widget.items.map((item) => {
          const isChecked = Boolean(checkedMap[item.id]);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setCheckedMap((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
              className={`w-full text-left flex items-start gap-2.5 px-2.5 py-2 border cursor-pointer transition-colors ${
                isChecked
                  ? 'border-emerald-500/40 bg-emerald-950/25'
                  : 'border-slate-800 bg-[#0b1218] hover:border-slate-700'
              }`}
            >
              {isChecked ? (
                <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className={`text-xs ${isChecked ? 'text-emerald-100' : 'text-slate-200'}`}>
                  {item.label}
                </div>
                {item.detail && (
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">{item.detail}</div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Wszystkie',
  catalog: 'Katalog',
  geography: 'Geografia',
  mathematics: 'Matematyka',
  astronomy: 'Astronomia',
  engineering: 'Inżynieria',
  philosophy: 'Filozofia',
};

export const ArchiveReaderWidget: React.FC<{
  widget: Extract<ChatRichWidget, { kind: 'archive-reader' }>;
}> = ({ widget }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string>(widget.documents[0]?.id ?? '');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const categories = useMemo(() => {
    const uniq = Array.from(new Set(widget.documents.map((d) => d.category)));
    return ['all', ...uniq];
  }, [widget.documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return widget.documents.filter((d) => {
      if (category !== 'all' && d.category !== category) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.author.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        d.catalogCode.toLowerCase().includes(q)
      );
    });
  }, [widget.documents, search, category]);

  const activeDoc = filtered.find((d) => d.id === selectedId) ?? filtered[0] ?? null;

  const handleCopyDoc = (doc: NonNullable<typeof activeDoc>) => {
    const txt = `[${doc.catalogCode}] ${doc.title} — ${doc.author} (${doc.era})\nStatus: ${doc.historicalStatus}\n${doc.summary}\nFragment: ${doc.excerpt}`;
    navigator.clipboard?.writeText(txt).catch(() => {});
    setCopiedId(doc.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === doc.id ? null : prev)), 1600);
  };

  return (
    <div
      data-testid="chat-archive-reader"
      className="border border-amber-500/40 bg-[#0d0b08] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-amber-500/20 pb-2.5">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <span>{widget.title}</span>
          </div>
          <div className="text-[11px] font-mono text-amber-300/80 mt-0.5">{widget.subtitle}</div>
        </div>
        <span className="px-2 py-0.5 border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono text-amber-200">
          {filtered.length}/{widget.documents.length} dzieł
        </span>
      </div>

      <div className="border border-amber-500/25 bg-amber-950/20 px-2.5 py-1.5 text-[11px] font-mono text-amber-100/90">
        {widget.provenanceNotice}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Szukaj autora, dzieła lub sygnatury (np. Euklides, Pinakes)..."
            aria-label="Szukaj w archiwum Biblioteki Aleksandryjskiej"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-[#07090f] border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2 py-1 text-[11px] font-mono border cursor-pointer ${
                category === cat
                  ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                  : 'border-slate-800 bg-[#090c12] text-slate-400 hover:text-slate-200'
              }`}
            >
              {CATEGORY_LABELS[cat] ?? cat}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 space-y-1 max-h-56 overflow-y-auto pr-1">
          {filtered.map((doc) => {
            const selected = activeDoc?.id === doc.id;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => setSelectedId(doc.id)}
                className={`w-full text-left px-2.5 py-2 border transition-colors cursor-pointer ${
                  selected
                    ? 'border-amber-400/70 bg-amber-500/15'
                    : 'border-slate-800 bg-[#080a10] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span className="text-amber-300 font-semibold">{doc.catalogCode}</span>
                  <span className="text-slate-400">{doc.era}</span>
                </div>
                <div className="text-xs font-medium text-slate-100 mt-0.5 line-clamp-1">{doc.title}</div>
                <div className="text-[11px] text-slate-400 truncate">{doc.author}</div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="text-xs font-mono text-slate-500 p-3 border border-slate-800">
              Brak zwojów pasujących do filtra.
            </div>
          )}
        </div>

        <div className="md:col-span-7 border border-slate-800 bg-[#07090f] p-3 space-y-2">
          {activeDoc ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono text-amber-300 uppercase">
                    {activeDoc.catalogCode} · {activeDoc.era} · {activeDoc.historicalStatus}
                  </div>
                  <div className="text-sm font-semibold text-white mt-0.5">{activeDoc.title}</div>
                  <div className="text-xs text-slate-300">{activeDoc.author}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyDoc(activeDoc)}
                  className="inline-flex items-center gap-1 px-2 py-1 border border-slate-700 text-[11px] font-mono text-slate-200 hover:border-amber-400 cursor-pointer shrink-0"
                >
                  {copiedId === activeDoc.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Skopiowano
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Kopiuj
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{activeDoc.summary}</p>
              <div className="border-l-2 border-amber-400/70 bg-amber-950/20 px-2.5 py-2 text-xs font-mono text-amber-100/95 leading-relaxed">
                „{activeDoc.excerpt}”
              </div>
            </>
          ) : (
            <div className="text-xs font-mono text-slate-500">Wybierz zwój z katalogu po lewej.</div>
          )}
        </div>
      </div>
    </div>
  );
};

export const INTERACTIVE_LIBRARY_SUMMON_ITEMS = [
  { kind: 'chart' as const, label: 'Wykres Recharts', icon: BarChart3 },
  { kind: 'tabs' as const, label: 'Zakładki Algorytmów', icon: Layers },
  { kind: 'poll' as const, label: 'Ankieta Operacyjna', icon: Vote },
  { kind: 'checklist' as const, label: 'Lista AEGIS-2', icon: ListChecks },
  { kind: 'alexandria' as const, label: 'Czytnik Aleksandrii', icon: BookOpen },
];
