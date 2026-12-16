/** Các tài liệu ở trang Docs. Trang Docs và trợ lý AI dùng chung danh sách này. */
export interface DocFile {
  name: string
  title: string
  path?: string
  category: string
  /** Ai nên đọc, hiện dưới tiêu đề để người đọc biết trang có dành cho mình không */
  audience: string
  /** Tab lấy dữ liệu từ API thay vì file markdown tĩnh */
  remote?: boolean
}

export const docFiles: DocFile[] = [
  { name: 'introduction', title: 'Giới thiệu', path: 'introduction.md', category: 'Bắt đầu', audience: 'Mọi người: PO, BU, designer, QA, dev' },
  { name: 'sdui', title: 'SDUI là gì?', path: 'sdui-intro.md', category: 'Bắt đầu', audience: 'PO, designer, marketing, QA.' },
  { name: 'integration-overview', title: 'Tổng quan tích hợp', path: 'integration-overview.md', category: 'Tích hợp (dev)', audience: 'Dev chuẩn bị tích hợp Cornerstone' },
  { name: 'INTEGRATION', title: 'Mini App (RN)', path: 'INTEGRATION.md', category: 'Tích hợp (dev)', audience: 'Dev Mini App React Native' },
  { name: 'native-kmm', title: 'Native / KMM', path: 'native-kmm.md', category: 'Tích hợp (dev)', audience: 'Dev Android, iOS, KMM. Nội dung đồng bộ từ repo native-widget' },
  { name: 'api', title: 'API lấy layout', path: 'api.md', category: 'Tích hợp (dev)', audience: 'Dev, QA' },
  { name: 'changelog', title: 'ChangeLog', category: 'Theo dõi version', remote: true, audience: 'Mọi team dùng Cornerstone' },
  { name: 'release-notes', title: 'Viết release notes', path: 'release-notes.md', category: 'Theo dõi version', audience: 'Người phát hành package' },
  { name: 'layout-preview-contract', title: 'Preview layout trên mini app', path: 'layout-preview-contract.md', category: 'Nội bộ', audience: 'Team be-platform, miniapp, momo-app, native-widget' },
  { name: 'sync-native-widget', title: 'Đồng bộ tài liệu', path: 'sync-native-widget.md', category: 'Nội bộ', audience: 'Maintainer của tool' },
]
