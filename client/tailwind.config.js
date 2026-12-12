/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#111111',
        paper: '#FFF3D6',
        board: '#FFF8E7',
        sky: { brand: '#3A86FF' },
        brand: {
          yellow: '#FFD60A',
          pink: '#FF5DA2',
          red: '#FF3B30',
          lime: '#9BE15D',
          teal: '#00C2A8',
          violet: '#8B5CF6',
          orange: '#FF7A1A',
          blue: '#3A86FF',
        },
      },
      fontFamily: {
        sans: [
          'system-ui',
          '-apple-system',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
        ],
        display: ['"ZCOOL QingKe HuangYou"', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
        latin: ['"Archivo Black"', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"Space Mono"', 'ui-monospace', '"PingFang SC"', '"Microsoft YaHei"', 'monospace'],
        serif: ['"Noto Serif SC"', '"Songti SC"', '"STSong"', 'serif'],
      },
      borderWidth: {
        3: '3px',
      },
      boxShadow: {
        'hard-xs': '2px 2px 0 #111111',
        'hard-sm': '3px 3px 0 #111111',
        hard: '4px 4px 0 #111111',
        'hard-md': '6px 6px 0 #111111',
        'hard-lg': '8px 8px 0 #111111',
        'hard-xl': '12px 12px 0 #111111',
        'hard-yellow': '6px 6px 0 #FFD60A',
      },
    },
  },
  plugins: [],
};
