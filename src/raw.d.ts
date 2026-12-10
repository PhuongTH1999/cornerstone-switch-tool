declare module '*.md?raw' {
  const content: string
  export default content
}

// Vite's glob import and env, declared by hand instead of `vite/client`.
interface ImportMeta {
  glob<T = unknown>(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, T>
  // DEV and PROD are booleans at runtime; only their truthiness is used.
  env: Record<string, string | undefined>
}
