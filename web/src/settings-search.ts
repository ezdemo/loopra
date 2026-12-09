export type SettingSearchItem = { category: string; title: string; keywords: string };

const fields: Record<string, string[]> = {
  '通用': ['工作模式', '个人资料', '外观', '强调色', '语言', '界面缩放', '系统通知', '通知提示音', '默认打开应用', '界面动画'],
  '宠物': ['显示宠物', '宠物大小', '宠物位置', '我的宠物'],
  '关于': ['Loopra Web 服务', '数据存储', '帮助中心'],
  '项目': ['添加本地项目', '项目绝对路径', '会话管理', '需求池'],
  '服务器': ['后端 API 地址'],
  '远程访问': ['中继地址', '配对链接'],
  '网络代理': ['代理地址', '出站代理'],
  '智能体与会话': ['默认权限模式', '推理强度', '快速模式', '自动工作区上下文'],
  '模型用途': ['新会话默认模型', '当前聊天模型', '工具模型', '图片理解模型'],
  '系统提示词': ['系统提示词'],
};
const aliases: Record<string, string> = {
  '工作模式': '编程 办公 workbench mode code office',
  '语言': '语言 显示语言 language display language english chinese',
  '个人资料': '头像 昵称 用户名 本地 profile avatar nickname username account',
  '工具模型': '标题 会话命名 命令校验模型 自动审批 title',
  '外观': '主题 深色 浅色 跟随系统 theme appearance dark light system',
  '强调色': '主题颜色 自定义颜色 配色 accent color accent',
  '界面缩放': '字体 大小 比例 font size zoom ui scale interface scale',
  '系统通知': '系统通知 通知 system notifications notifications notification',
  '通知提示音': '声音 音效 sound notification sound audio',
  '默认打开应用': '文件管理器 终端 File Explorer Terminal PowerShell Git Bash Zsh Bash default open app',
  '宠物': '宠物 pet',
  '显示宠物': '宠物 pet 开关 显示 隐藏',
  '界面动画': '动效 实验室 animation animations ui animations',
  '代理地址': '代理 proxy socks http https 出站 网络 直连',
  '出站代理': '代理 proxy socks http https 网络 直连',
};
export const settingSearchItems: SettingSearchItem[] = Object.entries(fields).flatMap(([category, titles]) =>
  titles.map(title => ({ category, title, keywords: aliases[title] || '' })));

export function searchSettings(query: string, categories: { name: string; keywords: string }[]): SettingSearchItem[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const fields = settingSearchItems.filter(item => `${item.category} ${item.title} ${item.keywords}`.toLowerCase().includes(text));
  const sections = categories.filter(item => `${item.name} ${item.keywords}`.toLowerCase().includes(text)
    && !fields.some(field => field.category === item.name))
    .map(item => ({ category: item.name, title: item.name, keywords: item.keywords }));
  return [...fields, ...sections];
}
