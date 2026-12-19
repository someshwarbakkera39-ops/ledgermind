import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownMessageProps {
  content: string;
}

export function MarkdownMessage({ content }: MarkdownMessageProps) {
  return (
    <div className="space-y-2 text-xs leading-relaxed break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="text-sm font-bold text-slate-900 dark:text-white mt-2 mb-1">{children}</h1>,
          h2: ({ children }) => <h2 className="text-xs font-bold text-slate-900 dark:text-white mt-2 mb-1">{children}</h2>,
          h3: ({ children }) => <h3 className="text-xs font-semibold text-teal-700 dark:text-teal-300 mt-1.5 mb-0.5">{children}</h3>,
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-4 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-4 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>,
          code: ({ className, children }) => {
            const isBlock = Boolean(className);
            return isBlock ? (
              <pre className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-slate-100 dark:border-slate-700 dark:bg-[#070D1A]">
                <code>{children}</code>
              </pre>
            ) : (
              <code className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[11px] text-teal-700 dark:bg-slate-900 dark:text-teal-300">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="min-w-full border-collapse text-left text-[11px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-100 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold dark:border-slate-700 whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-slate-100 px-2.5 py-1.5 dark:border-slate-800 font-mono tabular-nums">
              {children}
            </td>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-teal-500 pl-3 italic text-slate-600 dark:text-slate-300">
              {children}
            </blockquote>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
