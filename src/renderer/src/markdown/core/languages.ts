/**
 * 代码语言标识与显示名。
 *
 * 纯函数：把围栏里的别名收敛成 shiki 的规范 id，并给出顶栏展示用的名字。
 * 未知语言不丢信息——原样展示用户写的标识。
 */

/** 常见别名 → shiki 规范 id。 */
const ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  py: 'python',
  python3: 'python',
  py3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'shellsession',
  ps: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  cplusplus: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  'c#': 'csharp',
  cs: 'csharp',
  rb: 'ruby',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  golang: 'go',
  objc: 'objective-c',
  htm: 'html',
  xhtml: 'html',
  svg: 'xml',
  mk: 'makefile',
  make: 'makefile',
  docker: 'dockerfile',
  gql: 'graphql',
  proto: 'protobuf',
  tex: 'latex',
  nasm: 'asm',
  wat: 'wasm',
  jl: 'julia',
  pl: 'perl',
  ex: 'elixir',
  exs: 'elixir',
  erl: 'erlang',
  hs: 'haskell',
  sc: 'scala',
  clj: 'clojure',
  cljs: 'clojure',
  coffee: 'coffeescript',
  cmd: 'bat',
  batch: 'bat',
  txt: 'text',
  plaintext: 'text',
  plain: 'text',
  log: 'text',
  conf: 'ini',
  env: 'dotenv',
  reg: 'regexp',
  regex: 'regexp',
}

/** 规范 id → 展示名；未列出的直接显示 id。 */
const DISPLAY: Record<string, string> = {
  abap: 'ABAP',
  apex: 'Apex',
  asm: 'Assembly',
  bash: 'Bash',
  bat: 'Batch',
  c: 'C',
  clojure: 'Clojure',
  cmake: 'CMake',
  coffeescript: 'CoffeeScript',
  cpp: 'C++',
  csharp: 'C#',
  css: 'CSS',
  csv: 'CSV',
  dart: 'Dart',
  diff: 'Diff',
  dockerfile: 'Dockerfile',
  dotenv: 'Dotenv',
  elixir: 'Elixir',
  erlang: 'Erlang',
  fish: 'Fish',
  gdscript: 'GDScript',
  glsl: 'GLSL',
  go: 'Go',
  graphql: 'GraphQL',
  groovy: 'Groovy',
  haskell: 'Haskell',
  hcl: 'HCL',
  html: 'HTML',
  http: 'HTTP',
  ini: 'INI',
  java: 'Java',
  javascript: 'JavaScript',
  json: 'JSON',
  json5: 'JSON5',
  jsonc: 'JSONC',
  jsx: 'JSX',
  julia: 'Julia',
  kotlin: 'Kotlin',
  latex: 'LaTeX',
  less: 'Less',
  lua: 'Lua',
  makefile: 'Makefile',
  markdown: 'Markdown',
  matlab: 'MATLAB',
  mdx: 'MDX',
  nginx: 'Nginx',
  nim: 'Nim',
  nix: 'Nix',
  objective_c: 'Objective-C',
  'objective-c': 'Objective-C',
  ocaml: 'OCaml',
  perl: 'Perl',
  php: 'PHP',
  powershell: 'PowerShell',
  prisma: 'Prisma',
  protobuf: 'Protobuf',
  python: 'Python',
  r: 'R',
  razor: 'Razor',
  regexp: 'RegExp',
  ruby: 'Ruby',
  rust: 'Rust',
  sass: 'Sass',
  scala: 'Scala',
  scss: 'SCSS',
  shellscript: 'Shell',
  shellsession: 'Shell',
  solidity: 'Solidity',
  sql: 'SQL',
  svelte: 'Svelte',
  swift: 'Swift',
  systemd: 'systemd',
  tcl: 'Tcl',
  terraform: 'Terraform',
  text: '纯文本',
  toml: 'TOML',
  tsx: 'TSX',
  typescript: 'TypeScript',
  vim: 'Vim',
  vue: 'Vue',
  wasm: 'WebAssembly',
  xml: 'XML',
  yaml: 'YAML',
  zig: 'Zig',
}

/** 不需要着色、按纯文本处理的标识。 */
const PLAIN_TEXT = new Set(['text', 'plain', 'plaintext', 'none'])

/**
 * 把围栏语言标识收敛成规范 id。
 * 支持传入 `python`、`language-python`、`py` 等写法；空值返回 null。
 */
export function normalizeCodeLanguage(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().toLowerCase().replace(/^language-/, '')
  if (!value) return null
  return ALIASES[value] ?? value
}

/** 顶栏展示名；没有语言时显示「纯文本」。 */
export function codeLanguageLabel(raw?: string | null): string {
  const id = normalizeCodeLanguage(raw)
  if (!id) return '纯文本'
  return DISPLAY[id] ?? id
}

/** 是否按纯文本处理（不做高亮）。 */
export function isPlainTextLanguage(raw?: string | null): boolean {
  const id = normalizeCodeLanguage(raw)
  return !id || PLAIN_TEXT.has(id)
}

/** 语言展示名映射，供测试或其他宿主复用。 */
export function codeLanguageDisplayName(id: string): string {
  return DISPLAY[id] ?? id
}
