import { describe, expect, it } from 'vitest';

import { forbiddenCss } from './custom-css.ts';

describe('what custom CSS may hold (THM-012)', () => {
  it.each([
    '',
    '.hero { color: red; scroll-behavior: smooth }',
    '@media (min-width: 40em) { .button::after { content: "→"; } }',
    '@font-face { font-family: Own; src: url("https://fonts.example/own.woff2") }',
    '.a { background: url(/files/paper.png), url(data:image/png;base64,iVBORw0KGgo=) }',
    '.a::before { content: "\\201C" }',
    '/* @import is not allowed here */ .a { color: red }',
    '.a { color: red', // Unfinished, as while it is typed: browsers close it.
  ])('allows %j', (css) => {
    expect(forbiddenCss(css)).toBeNull();
  });

  it.each([
    ['@import url("https://evil.example/x.css");', '@import'],
    ['@IMPORT "x.css";', '@import'],
    ['@\\69mport "x.css";', '@import'],
    ['@\\000069 mport "x.css";', '@import'],
    ['.a { content: "/*" } @import "x.css"; .b { content: "*/" }', '@import'],
    ['.a { content: "\\"/*" } @import "x.css"; /* */', '@import'],
    ['.a { width: expression(alert(1)) }', 'expression()'],
    ['.a { width: e\\78pression (alert(1)) }', 'expression()'],
    ['.a { behavior: url(x.htc) }', 'behavior'],
    ['.a{behavior:url(x.htc)}', 'behavior'],
    ['.a { -moz-binding: url(x.xml#y) }', '-moz-binding'],
    ['.a { background: url(javascript:alert(1)) }', 'javascript:'],
    ['.a { background: url("java\\\nscript:alert(1)") }', 'javascript:'],
    ['.a {} </style><script>alert(1)</script>', '</style'],
    ['.a { content: "</STYLE >" }', '</style'],
    ['.a { content: "\\3c/style>" }', '</style'],
    ['<!-- .a {} -->', '<!--'],
    ['.a { background: url(http://tracker.example/x.png) }', 'url()'],
    ['.a { background: url( "\\68ttp://tracker.example/x.png" ) }', 'url()'],
    ['.a { background: url(data:text/html,x) }', 'url()'],
    ['.a { background: url(da\tta:text/html,x) }', 'url()'],
  ])('refuses %j', (css, construct) => {
    expect(forbiddenCss(css)).toBe(construct);
  });
});
