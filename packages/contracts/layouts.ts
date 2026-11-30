import {PUBLICATION_THEMES,type PublicationTheme} from './publication';

const existingLayout=[
 {id:'minimal-editorial-v1',name:'简约杂志风',note:'结合整改要求与套件示例：宋体标题、香槟金章节、事实卡片、步骤与自检清单，配套900×384封面',paper:'#f7f7f5',cover:'#ffffff',ink:'#1c1c1a',accent:'#a4844f',serif:true},
] as const;
export const ARTICLE_LAYOUTS = [
  ...existingLayout,
  ...PUBLICATION_THEMES.slice(1).map(([id, name]) => ({
    id, name, note: 'gzh-design-skill 公众号主题',
  })),
];
export type ArticleLayoutId = PublicationTheme;
export function articleLayout(value:unknown){const layout=ARTICLE_LAYOUTS.find(t=>t.id===value);if(!layout)throw new Error('未知排版模板');return layout;}
