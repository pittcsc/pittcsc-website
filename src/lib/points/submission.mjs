// Shared history has no category field. Identify snippets by their syntax so
// ordinary approach descriptions on LeetCode claims still read as prose.
export function submissionCode(summary) {
  const fenced = /^```[\w+#.-]*[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(summary);
  if (fenced) return fenced[1];
  const statement =
    /^[ \t]*(?:[\w.]+(?:\[[^\]\n]+\])*[ \t]*(?:[+*/%-]?=(?!=)|:=)|(?:if|for|while|def|class|elif|else)\b.+[:{][ \t]*$|(?:public |private |static |async )*(?:function|func|fn|class|const|let|var|int|void|bool|string)\s+\w+[^\n]*[;{=]|return\b.*[;()[\]]|\w[\w.]*\(.*\);?$)/m;
  return statement.test(summary) ? summary : null;
}

// Highlight common tokens as text. Never evaluate a submission or turn it into HTML.
const token =
  /("[^"\n]*"|'[^'\n]*')|(#.*|\/\/.*)|\b(if|else|elif|for|while|in|of|return|break|continue|def|class|function|func|fn|let|const|var|public|private|static|void|int|bool|string|new|import|from|and|or|not|True|False|None|true|false|null)\b|\b(\d+(?:\.\d+)?)\b|\b(\w+)(?=\()/g;

export function codeTokens(code) {
  const parts = [];
  let start = 0;
  for (const match of code.matchAll(token)) {
    if (match.index > start)
      parts.push({ text: code.slice(start, match.index) });
    const type = ["string", "comment", "keyword", "number", "call"].find(
      (_, index) => match[index + 1] !== undefined,
    );
    parts.push({ text: match[0], type });
    start = match.index + match[0].length;
  }
  if (start < code.length) parts.push({ text: code.slice(start) });
  return parts;
}
