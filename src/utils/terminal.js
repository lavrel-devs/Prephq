const chalkModule = require('chalk');
const gradientModule = require('gradient-string');

const chalk = chalkModule.default || chalkModule;
const gradient = gradientModule.default || gradientModule;

const brand = gradient([
  '#2563EB',
  '#6366F1',
  '#A855F7',
  '#EC4899'
]);

const line = chalk.hex('#334155')(
  '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'
);

const log = {
  banner() {
    console.clear();

    console.log('\n' + brand(`
W       W  RRRR    EEEEE  DDDD   DDDD   IIIII
W       W  R   R   E      D   D  D   D    I
W   W   W  RRRR    EEEE   D   D  D   D    I
 W W W W   R  R    E      D   D  D   D    I
  W   W    R   R   EEEEE  DDDD   DDDD   IIIII
    `));

    console.log(
      chalk.hex('#94A3B8')('        THE STUDENT LEARNING PLATFORM')
    );

    console.log(line);
  },

  section(title) {
    console.log(
      '\n' + chalk.hex('#60A5FA').bold(`  ◆ ${title.toUpperCase()}`)
    );
  },

  success(message) {
    console.log(
      `  ${chalk.hex('#4ADE80')('●')} ${chalk.hex('#CBD5E1')(message)}`
    );
  },

  warning(message) {
    console.log(
      `  ${chalk.hex('#FBBF24')('▲')} ${chalk.hex('#CBD5E1')(message)}`
    );
  },

  error(message) {
    console.log(
      `  ${chalk.hex('#F87171')('✖')} ${chalk.hex('#CBD5E1')(message)}`
    );
  },

  info(label, value) {
    console.log(
      `  ${chalk.hex('#94A3B8')(label.padEnd(18))} ${chalk.hex('#E2E8F0')(String(value))}`
    );
  },

  seoSection(title) {
    console.log(
      '\n' + chalk.hex('#C084FC').bold(`  ◈ ${title.toUpperCase()}`)
    );
  },

  seo(message) {
    console.log(
      `  ${chalk.hex('#A855F7')('◆')} ${chalk.hex('#CBD5E1')(message)}`
    );
  },

  divider() {
    console.log(line);
  },

  footer() {
    console.log(
      '\n' + chalk.hex('#64748B')('  WREDDI • IDEAS INTO REALITY.')
    );

    console.log(
      chalk.hex('#475569')('  Built for students. Designed for progress.\n')
    );
  }
};

module.exports = log;
