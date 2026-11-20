import bash from 'highlight.js/lib/languages/bash'
import diff from 'highlight.js/lib/languages/diff'
import gradle from 'highlight.js/lib/languages/gradle'
import groovy from 'highlight.js/lib/languages/groovy'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import plaintext from 'highlight.js/lib/languages/plaintext'
import properties from 'highlight.js/lib/languages/properties'
import shell from 'highlight.js/lib/languages/shell'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

/**
 * Bộ ngôn ngữ tô màu code dùng chung cho trang đọc changelog (rehype-highlight)
 * và trình soạn thảo (lowlight). Chỉ đăng ký ngôn ngữ cần thiết để bundle nhỏ.
 */
export const HIGHLIGHT_LANGUAGES = {
  bash, diff, gradle, groovy, javascript, json, kotlin, plaintext, properties, shell, swift, typescript, xml, yaml,
}

/** Alias thường gặp trong release notes, bổ sung cho alias sẵn có của highlight.js */
export const HIGHLIGHT_ALIASES: Record<string, string[]> = {
  bash: ['sh', 'zsh', 'terminal'],
  kotlin: ['kt', 'kts'],
  typescript: ['ts', 'tsx'],
  javascript: ['js', 'jsx'],
  json: ['jsonc', 'json5'],
  plaintext: ['text', 'txt'],
}

/** Ngôn ngữ hiện ở bộ chọn của code block trong trình soạn thảo */
export const CODE_LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Không tô màu' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'swift', label: 'Swift' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'json', label: 'JSON' },
  { value: 'bash', label: 'Bash' },
  { value: 'gradle', label: 'Gradle' },
  { value: 'groovy', label: 'Groovy' },
  { value: 'xml', label: 'XML' },
  { value: 'yaml', label: 'YAML' },
  { value: 'properties', label: 'Properties' },
  { value: 'diff', label: 'Diff' },
]
