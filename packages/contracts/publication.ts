export interface WechatSettings {appId:string;author:string;hasSecret:boolean}
export interface WechatSettingsInput {appId:string;author:string;secret?:string}
export interface PublicationSource {json:string;stale:boolean;theme?:PublicationTheme}
export interface PublicationPreview {jobId:string;url:string;cover:string;warnings:string[];title:string;json:string;sample?:boolean}
export interface PublicationResult {mediaId:string;draftUrl:string;alreadyCreated?:boolean}
export const PUBLICATION_THEMES = [
  ['minimal-editorial-v1', '简约杂志风'],
  ['moyu-green', '摸鱼绿'],
  ['red-white', '红白色系'],
  ['graphite-minimal', '石墨极简风'],
  ['zen-whitespace', '留白禅意风'],
  ['moyu-ticket', '摸鱼票据风'],
  ['olive-journal', '橄榄手记'],
] as const;
export type PublicationTheme = (typeof PUBLICATION_THEMES)[number][0];

export function publicationTheme(value: unknown): PublicationTheme {
  const theme = PUBLICATION_THEMES.find(([id]) => id === value)?.[0];
  if (value !== undefined && !theme) throw new Error('未知公众号排版主题');
  return theme ?? 'minimal-editorial-v1';
}
