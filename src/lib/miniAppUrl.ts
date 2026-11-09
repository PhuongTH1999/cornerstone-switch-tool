export const DEFAULT_MINI_APP_URL = 'momo://action=marketing&refId=cornerstone_sdui&featureCode=cornerstone_sdui'

/**
 * Dựng link mở Mini App kèm một id. Mặc định tham số là `templateId` (SDUI template);
 * truyền `paramName = 'snapshotId'` cho preview layout. Chỉ id đi vào link, không bao giờ là dữ liệu.
 */
export function buildMiniAppUrl(baseUrl: string, templateId: string, paramName = 'templateId'): string {
  const base = baseUrl.trim()
  if (!base) throw new Error('Chưa cấu hình Mini App URL.')
  if (!templateId) throw new Error(paramName === 'templateId' ? 'Template chưa có ID.' : `Thiếu ${paramName}.`)

  const token = `{${paramName}}`
  if (base.includes(token)) {
    return base.split(token).join(encodeURIComponent(templateId))
  }

  // MoMo's action deep link is a legacy ampersand-delimited format rather
  // than a standard URL query. Mini App launch data belongs in `params`.
  if (/^momo:\/\/action=/i.test(base)) {
    const params = encodeURIComponent(JSON.stringify({ [paramName]: templateId }))
    const withoutExistingParams = base.replace(/&params=[^&]*/i, '')
    return `${withoutExistingParams}&params=${params}`
  }

  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new Error('Mini App URL phải là URL đầy đủ hoặc deep link hợp lệ.')
  }
  url.searchParams.set(paramName, templateId)
  return url.href
}
