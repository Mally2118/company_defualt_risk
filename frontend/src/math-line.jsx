import React from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

export default function MathLine({ text }) {
  const html = katex.renderToString(text, {
    throwOnError: false,
    displayMode: true,
    trust: false,
  });
  return (
    <div className="formula-math" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
