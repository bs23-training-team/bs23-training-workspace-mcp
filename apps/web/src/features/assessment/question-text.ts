/**
 * A question text may hold code in a fenced block (three backticks, an optional language name, the code, three backticks on a line of their own).
 * This splits the text into plain text and code. It only finds the blocks: nothing is interpreted as HTML or markdown.
 * A fence that is never closed is not a block: that text stays plain text, backticks included.
 */
export type QuestionPart = { kind: "text"; value: string } | { kind: "code"; value: string; language: string };

const opening = /^ {0,3}```([\w+#.-]{0,30})[ \t]*$/;
const closing = /^ {0,3}```[ \t]*$/;

export function splitQuestionText(text: string): QuestionPart[] {
  if (!text.includes("```")) return [{ kind: "text", value: text }];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const parts: QuestionPart[] = [];
  let plain: string[] = [];
  let index = 0;
  const flush = () => {
    const value = plain.join("\n");
    if (value.trim()) parts.push({ kind: "text", value });
    plain = [];
  };
  while (index < lines.length) {
    const open = opening.exec(lines[index]);
    const end = open ? lines.findIndex((line, at) => at > index && closing.test(line)) : -1;
    if (open && end !== -1) {
      flush();
      parts.push({ kind: "code", value: lines.slice(index + 1, end).join("\n"), language: open[1] });
      index = end + 1;
    } else {
      plain.push(lines[index]);
      index += 1;
    }
  }
  flush();
  return parts.length ? parts : [{ kind: "text", value: text }];
}
