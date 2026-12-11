/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      boxShadow: {
        board: '0 20px 50px -12px rgba(15, 23, 42, 0.45)',
        tile: 'inset 0 0 0 1px rgba(15, 23, 42, 0.14)',
      },
    },
  },
  plugins: [],
};
