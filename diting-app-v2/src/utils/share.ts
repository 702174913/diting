import { useUserStore } from '@/stores/user'
import { getInviteCode, sharePath } from '@/utils/referral'

/**
 * 生成分享内容：路径带上当前登录用户的邀请码（?invite=CODE）。
 * 接收方进入后由 `captureParentUserId` 接住，注册时作为 inviteCode 上报。
 *
 * 注意：`onShareAppMessage` 必须在页面文件里直接调用（小程序编译器按源码静态识别
 * 页面运行时钩子），所以这里只返回内容工厂，由页面注册钩子。
 */
export function useShareContent(path: string, title: string) {
  const userStore = useUserStore()
  return () => {
    const code = userStore.userInfo?.inviteCode || getInviteCode() || ''
    return { title, path: sharePath(path, code) }
  }
}
