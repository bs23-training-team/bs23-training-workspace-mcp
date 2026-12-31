"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders the lesson markdown. The content comes from the AI, so it is rendered as markdown
 * (never as HTML) - `dangerouslySetInnerHTML` is not used anywhere.
 */
export function LessonMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="text-sm leading-relaxed text-ink">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children, ...props }) => <h1 className="mt-6 border-b border-line pb-2 text-xl font-semibold text-ink first:mt-0" {...props}>{children}</h1>,
          h2: ({ children, ...props }) => <h2 className="mt-6 text-lg font-semibold text-ink first:mt-0" {...props}>{children}</h2>,
          h3: ({ children, ...props }) => <h3 className="mt-5 text-base font-semibold text-ink first:mt-0" {...props}>{children}</h3>,
          h4: ({ children, ...props }) => <h4 className="mt-4 text-sm font-semibold text-ink first:mt-0" {...props}>{children}</h4>,
          p: (props) => <p className="mt-3 first:mt-0" {...props} />,
          ul: (props) => <ul className="mt-3 list-disc space-y-1 pl-6" {...props} />,
          ol: (props) => <ol className="mt-3 list-decimal space-y-1 pl-6" {...props} />,
          li: (props) => <li className="leading-relaxed" {...props} />,
          a: (props) => (
            <a className="text-brand-700 underline underline-offset-2 hover:text-brand-600" target="_blank" rel="noopener noreferrer" {...props} />
          ),
          strong: (props) => <strong className="font-semibold text-ink" {...props} />,
          blockquote: (props) => <blockquote className="mt-3 border-l-4 border-brand-200 pl-4 text-muted" {...props} />,
          hr: () => <hr className="my-6 border-line" />,
          code: ({ className, children, ...props }) => {
            // A fenced block arrives with a "language-xxx" class; inline code does not.
            const isBlock = typeof className === "string" && className.includes("language-");
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-lg border border-line bg-slate-50 p-4 font-mono text-xs leading-relaxed text-ink" {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em] text-ink" {...props}>
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-slate-50 p-4 font-mono text-xs leading-relaxed">{children}</pre>
          ),
          table: (props) => (
            <div className="mt-4 overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-max text-left text-sm" {...props} />
            </div>
          ),
          thead: (props) => <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted" {...props} />,
          th: (props) => <th className="px-3 py-2 font-medium" {...props} />,
          td: (props) => <td className="border-t border-line px-3 py-2 align-top" {...props} />,
          img: (props) => (
            // The image URL comes from the AI's markdown, so it cannot go through next/image.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="mt-3 max-w-full rounded-lg" alt={props.alt ?? ""} {...props} />
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
