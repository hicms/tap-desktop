import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';

const CJK_STACK = "'PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', -apple-system, 'Segoe UI', sans-serif";

/** Bright green accent on a cool-grey page with white, softly bordered cards. */
export const yunyiTheme = defineTheme({
  name: 'yunyi',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['#00c227', '#2ee65c'],
    '--color-on-accent': ['#ffffff', '#04210c'],
    '--color-accent-muted': ['#e3f9e8', '#0f3a1a'],
    '--color-text-accent': ['#00a81f', '#4ee67c'],
    '--color-icon-accent': ['#00a81f', '#4ee67c'],
    '--color-background-body': ['#f7f9fa', '#111418'],
    '--color-background-muted': ['#f0f4f5', '#1b2024'],
    '--color-border': ['#ebf0f0', '#2a3238'],
    '--color-text-primary': ['#1f2329', '#e8edf0'],
    '--color-text-secondary': ['#666c73', '#a3adb5'],
    '--color-error-muted': ['#fdeeee', '#3d1f22'],
    '--color-on-error-muted': ['#b4232c', '#ffaea7'],
    '--font-family-body': CJK_STACK,
    '--font-family-heading': CJK_STACK,
    '--radius-element': '0.5rem',
    '--radius-container': '1rem',
    '--radius-page': '1.5rem',
  },
  components: {
    button: {
      'variant:primary': {borderRadius: '999px'},
      'size:lg': {height: '48px', fontSize: '1rem'},
    },
    'text-input': {'size:lg': {minHeight: '48px', borderRadius: '12px', fontSize: '1rem'}},
    toast: {'type:info': {backgroundColor: '#ffffff', color: '#1f2329', border: '1px solid #ebf0f0', boxShadow: '0 8px 24px rgba(31, 35, 41, 0.12)'}},
    // The top 32px is the window's button strip.
    'top-nav': {base: {minHeight: '96px', paddingBlockStart: '32px', paddingInline: '24px'}},
    // Soft green-grey rail with large pill rows; the selected row lifts onto a white pill with green text.
    'side-nav': {base: {width: '200px', backgroundColor: 'transparent', backgroundImage: 'linear-gradient(180deg, light-dark(#f1f6f3, #1b2024), light-dark(#e8eeea, #161a1e))', paddingBlock: '16px', paddingInline: '12px'}},
    'side-nav-item': {
      base: {borderRadius: '999px', fontSize: '1rem', color: 'var(--color-text-primary)', marginBlock: '4px'},
      'size:lg': {minHeight: '56px', paddingInline: '16px', gap: '16px'},
      selected: {backgroundColor: 'light-dark(#ffffff, #2a3238)', color: 'var(--color-text-accent)', fontWeight: '600', boxShadow: '0 2px 10px rgba(31, 35, 41, 0.08)'},
    },
    // The large TextArea is the borderless writing surface of the translate panes; other forms keep the default field.
    'text-area': {'size:lg': {border: 'none', boxShadow: 'none', backgroundColor: 'transparent'}},
    // Panes size their fields to fit; a drag handle would let a field outgrow its pane and add a second scrollbar.
    'text-area-control': {base: {fontSize: '1rem', lineHeight: '1.7', resize: 'none'}},
  },
});
