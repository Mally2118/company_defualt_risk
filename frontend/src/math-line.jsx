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
    <div className="formula-math" tabIndex={0} aria-label="Математическая формула — доступна горизонтальная прокрутка" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
