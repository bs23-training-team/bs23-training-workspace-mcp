import { cn } from "@/lib/utils";
import { splitQuestionText } from "../question-text";

/**
 * The text of a question. Plain text keeps its line breaks; a fenced block is shown as code, in a monospace block that scrolls sideways
 * and keeps its indentation. Everything is a React text node: no HTML is ever built from the text.
 * A text without a fenced block looks exactly as it did before.
 */
export function QuestionText({ text, className }: { text: string; className?: string }) {
  const parts = splitQuestionText(text);
  if (parts.length === 1 && parts[0].kind === "text") {
    return <p className={cn("whitespace-pre-wrap", className)}>{parts[0].value}</p>;
  }
  return (
    <div className="space-y-3">
      {parts.map((part, index) => part.kind === "text"
        ? <p key={index} className={cn("whitespace-pre-wrap", className)}>{part.value}</p>
        : <pre key={index} className="overflow-x-auto rounded-md bg-slate-900 p-3 text-sm leading-relaxed text-slate-100" data-language={part.language || undefined}>
            <code className="font-mono whitespace-pre">{part.value}</code>
          </pre>)}
    </div>
  );
}
