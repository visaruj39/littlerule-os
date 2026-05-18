/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{html,ts}'],
  theme: {
    extend: {
      colors: {
        surface: '#0d0d0f',
        panel:   '#16181d',
        border:  '#2a2d36',
        accent:  '#6366f1',
      },
    },
  },
  plugins: [],
};
