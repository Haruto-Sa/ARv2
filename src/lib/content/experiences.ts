/**
 * 体験メニューの内容。トップページの横流れメニューと /content/ の一覧ページで共有する
 * 単一の情報源。片方にだけ追加・修正して表示がずれることを防ぐ。
 * path は withBase() を通す前の生パス。
 */
export type ExperienceCategory = 'AR' | '3Dシミュレーション' | '点群・映像';
export type ExperienceIcon = 'onsite-ar' | 'video360';

export interface Experience {
  title: string;
  description: string;
  category: ExperienceCategory;
  status: 'active' | 'soon';
  href?: string;
  image?: string;
  icon?: ExperienceIcon;
}

export const experiences: Experience[] = [
  {
    icon: 'onsite-ar',
    title: '現地AR',
    description: '宮古市の閉伊川水門で、実物の輪郭に水門モデルを重ねて観察します。',
    category: 'AR',
    status: 'active',
    href: '/ar/onsite/',
  },
  {
    image: '/images/menu/place-ar.jpg',
    title: '平面AR',
    description: 'テーブルや床などの平面を検出し、縮小した水門モデルを置いて、まわりから眺められます。',
    category: 'AR',
    status: 'active',
    href: '/ar/place',
  },
  {
    image: '/images/menu/heigawa-unity.jpg',
    title: '水門3Dシミュレーション',
    description:
      '閉伊川水門を実際の地形・まち並みとともにUnityで再現。警報発生時に水門が自動で閉まり、まちへの浸水がどう変わるかを3Dで確かめられます。',
    category: '3Dシミュレーション',
    status: 'active',
    href: '/heigawa/',
  },
  {
    image: '/images/menu/driftwood-unity.jpg',
    title: '小本川流木捕捉工シミュレーション',
    description: '流木を受け止める捕捉工を、小本川に見立てた川に配置して、水位や流木の変化を確かめられます。',
    category: '3Dシミュレーション',
    status: 'active',
    href: '/unity/',
  },
  {
    image: '/images/menu/matterport.jpg',
    title: '点群3D空間(Matterport)',
    description: '現地の点群スキャンを、埋め込みビューでそのまま歩き回れます。',
    category: '点群・映像',
    status: 'active',
    href: '/matterport/',
  },
  {
    icon: 'video360',
    title: '360度動画',
    description: '現地で撮影した360度映像を見られます。',
    category: '点群・映像',
    status: 'soon',
  },
];
