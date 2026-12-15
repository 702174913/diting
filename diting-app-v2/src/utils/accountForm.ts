/**
 * 账号表单通用工具：统一处理 uni-app 多端 input 事件与可选联系方式校验。
 */

/** uni 的 input 事件在小程序端是 { detail: { value } }，H5 端是原生 InputEvent */
export function bindInput(write: (value: string) => void) {
  return (event: InputEvent) => {
    const source = event as unknown as { detail?: { value?: string }, target?: { value?: string } }
    write(String(source.detail?.value ?? source.target?.value ?? ''))
  }
}

export function validateOptionalPhone(phone: string): string | null {
  if (phone && !/^\d{11}$/.test(phone)) {
    return '手机号需为 11 位数字，或留空'
  }
  return null
}

export function validateOptionalEmail(email: string): string | null {
  if (email && (email.length > 100 || !/^[^\s@]+@(?:[^\s@.]+\.)+[^\s@.]+$/.test(email))) {
    return '邮箱格式不正确，或留空'
  }
  return null
}
