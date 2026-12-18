// Bun text imports (`with { type: 'text' }`) used by the preview shell.
declare module '*.css' {
  const content: string;
  export default content;
}

declare module '*.js' {
  const content: string;
  export default content;
}
