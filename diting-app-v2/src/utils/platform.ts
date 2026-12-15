/**
 * 平台判定：条件编译保证 H5 构建为 true，微信小程序等非 H5 端为 false。
 * 用常量而不是模板条件，方便脚本逻辑与单测复用（单测未预处理时按非 H5 处理）。
 */
let h5 = true
// #ifndef H5
h5 = false
// #endif
export const IS_H5: boolean = h5
