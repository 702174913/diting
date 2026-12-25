/**
 * 上传接口（新后端 /api/client/upload/**）：
 * - 录音：POST /api/client/upload/audio，multipart 字段 `file`，单文件；
 * - 图片：POST /api/client/upload/images，multipart 字段 `files`（可多个），一次批量上传计 1 次；
 *   微信端 wx.uploadFile 只支持单文件，批量图片用手工 multipart 一次发出，
 *   避免一次多张被按多次请求计入每日上传次数（upload.daily.max，默认 3 次）。
 * 返回 UploadResponse：id 用于提交质检（audioUploadId / imageUploadIds）。
 */
import { ApiError, BASE_URL, bearerHeader, unwrapEnvelope } from './request'
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, MAX_AUDIO_BYTES, MAX_IMAGES, MAX_IMAGE_BYTES } from '@/utils/choose'
import type { UploadResponse } from '@/types/api'

/** 解析上传响应：uni.uploadFile 在小程序里给 string，H5 fetch 里给已解析对象 */
function parseUploadResponse<T>(raw: unknown, statusCode: number, token: string): T {
  let body: unknown = raw
  if (typeof raw === 'string') {
    try {
      body = JSON.parse(raw)
    }
    catch {
      throw new ApiError(statusCode >= 400 ? statusCode : 500, '上传响应格式不正确，请重试')
    }
  }
  return unwrapEnvelope<T>(body, statusCode, token)
}

/* ---------- 录音：uni.uploadFile（有进度） / H5 FormData ---------- */

export function uploadAudio(
  file: { path: string, name: string },
  token: string,
  onProgress?: (percent: number | null) => void,
): Promise<UploadResponse> {
  const url = `${BASE_URL}/api/client/upload/audio`
  const header = bearerHeader(token)
  if (typeof document !== 'undefined' && typeof fetch === 'function') {
    onProgress?.(null)
    return uploadAudioInBrowser(url, header, file, onProgress)
  }
  return new Promise<UploadResponse>((resolve, reject) => {
    const task = uni.uploadFile({
      url,
      filePath: file.path,
      name: 'file',
      header,
      success: (res: { statusCode?: number, data?: string }) => {
        try {
          resolve(parseUploadResponse<UploadResponse>(res.data ?? '', res.statusCode ?? 200, token))
        }
        catch (error) {
          reject(error instanceof Error ? error : new Error('上传失败，请重试'))
        }
      },
      fail: err => reject(err instanceof Error ? err : new Error('上传失败，请重试')),
    })
    task?.onProgressUpdate?.((update) => {
      onProgress?.(Math.round(update.progress || 0))
    })
  })
}

async function uploadAudioInBrowser(
  url: string,
  header: Record<string, string>,
  file: { path: string, name: string },
  onProgress?: (percent: number | null) => void,
): Promise<UploadResponse> {
  let source: Response
  try {
    source = await fetch(file.path, { credentials: 'omit' })
  }
  catch {
    throw new ApiError(0, '网络异常，请稍后重试')
  }
  if (!source.ok) {
    throw new ApiError(source.status, '读取所选录音失败，请重新选择')
  }
  const form = new FormData()
  form.append('file', await source.blob(), file.name)
  onProgress?.(null)
  // 不手写 Content-Type，由浏览器生成 multipart boundary。
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', credentials: 'omit', headers: header, body: form })
  }
  catch {
    throw new ApiError(0, '网络异常，请稍后重试')
  }
  onProgress?.(100)
  return parseUploadResponse<UploadResponse>(await response.text(), response.status, header.Authorization ? tokenOf(header.Authorization) : '')
}

function tokenOf(authorization: string): string {
  return authorization.replace(/^Bearer\s+/i, '')
}

/* ---------- 图片批量：一次请求、多个 `files` 字段 ---------- */

/** H5：FormData 原生支持同名多字段 */
async function uploadImagesInBrowser(
  url: string,
  header: Record<string, string>,
  files: { path: string, name: string }[],
  token: string,
): Promise<UploadResponse[]> {
  const form = new FormData()
  for (const file of files) {
    let source: Response
    try {
      source = await fetch(file.path, { credentials: 'omit' })
    }
    catch {
      throw new ApiError(0, '网络异常，请稍后重试')
    }
    if (!source.ok) {
      throw new ApiError(source.status, '读取所选图片失败，请重新选择')
    }
    form.append('files', await source.blob(), file.name)
  }
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', credentials: 'omit', headers: header, body: form })
  }
  catch {
    throw new ApiError(0, '网络异常，请稍后重试')
  }
  return parseUploadResponse<UploadResponse[]>(await response.text(), response.status, token)
}

/** 微信端：手工拼 multipart/form-data（request 支持 ArrayBuffer 原样发送） */
async function uploadImagesInMp(
  url: string,
  header: Record<string, string>,
  files: { path: string, name: string, size: number, type?: string }[],
  token: string,
): Promise<UploadResponse[]> {
  const fs = (uni as unknown as {
    getFileSystemManager?: () => {
      readFile: (options: {
        filePath: string
        success: (res: { data: ArrayBuffer }) => void
        fail: (err: unknown) => void
      }) => void
    }
  }).getFileSystemManager?.()
  if (!fs?.readFile) {
    throw new ApiError(501, '当前平台暂不支持批量上传图片')
  }
  const boundary = `diting${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  const chunks: Uint8Array[] = []

  for (const file of files) {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      fs.readFile({
        filePath: file.path,
        success: res => resolve(new Uint8Array(res.data)),
        fail: () => reject(new ApiError(500, `读取图片失败：${file.name}`)),
      })
    })
    const type = file.type || 'application/octet-stream'
    const safeName = file.name.replace(/["\r\n]/g, '_')
    chunks.push(encodeUtf8(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${safeName}"\r\nContent-Type: ${type}\r\n\r\n`))
    chunks.push(bytes)
    chunks.push(encodeUtf8('\r\n'))
  }
  chunks.push(encodeUtf8(`--${boundary}--\r\n`))

  let length = 0
  for (const chunk of chunks) {
    length += chunk.length
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }

  return new Promise<UploadResponse[]>((resolve, reject) => {
    uni.request({
      url,
      method: 'POST',
      withCredentials: false,
      header: {
        ...header,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      data: body.buffer as ArrayBuffer,
      success: (res) => {
        try {
          resolve(parseUploadResponse<UploadResponse[]>(res.data, res.statusCode, token))
        }
        catch (error) {
          reject(error instanceof Error ? error : new Error('上传失败，请重试'))
        }
      },
      fail: err => reject(err instanceof Error ? err : new Error('上传失败，请重试')),
    })
  })
}

/** UTF-8 字节：小程序没有 TextEncoder，用 encodeURIComponent 的百分号编码展开 */
export function encodeUtf8(text: string): Uint8Array {
  const escaped = encodeURIComponent(text)
  const bytes = new Uint8Array(escaped.length)
  let length = 0
  for (let i = 0; i < escaped.length; i++) {
    const char = escaped[i]
    if (char === '%') {
      bytes[length++] = Number.parseInt(escaped.slice(i + 1, i + 3), 16)
      i += 2
    }
    else {
      bytes[length++] = char.charCodeAt(0)
    }
  }
  return bytes.slice(0, length)
}

const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  bmp: 'image/bmp',
  gif: 'image/gif',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
}

export function imageContentType(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return CONTENT_TYPES[extension] ?? 'application/octet-stream'
}

/** 批量上传图片：校验数量与大小，返回与输入同序的 UploadResponse 列表 */
export async function uploadImages(
  files: { path: string, name: string, size: number, type?: string }[],
  token: string,
): Promise<UploadResponse[]> {
  if (files.length === 0) {
    return []
  }
  if (files.length > MAX_IMAGES) {
    throw new ApiError(400, `一次最多上传 ${MAX_IMAGES} 张图片`)
  }
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!IMAGE_EXTENSIONS.includes(extension)) {
      throw new ApiError(422, '图片仅支持 JPG / PNG / WEBP 等常见格式，请先转换')
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      throw new ApiError(422, `单张图片为空或超过 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB，请重新选择`)
    }
  }
  const url = `${BASE_URL}/api/client/upload/images`
  const header = bearerHeader(token)
  const payload = files.map(file => ({ ...file, type: file.type || imageContentType(file.name) }))
  if (typeof document !== 'undefined' && typeof fetch === 'function') {
    return uploadImagesInBrowser(url, header, payload, token)
  }
  return uploadImagesInMp(url, header, payload, token)
}

/** 上传录音前的本地预检：格式与大小（时长上限由服务端按配置校验） */
export function validateAudioFile(file: { name: string, size: number }): void {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!AUDIO_EXTENSIONS.includes(extension)) {
    throw new ApiError(422, '录音仅支持 MP3 / WAV / M4A 等常见格式，请先转换')
  }
  if (file.size <= 0 || file.size > MAX_AUDIO_BYTES) {
    throw new ApiError(422, `录音为空或超过 ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)}MB，请重新选择`)
  }
}
