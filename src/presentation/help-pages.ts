// The help pages in help/, built from docs/help/*.md, and which dialog opens which page.

/** Effect name to its help page, named after its dialog module. */
export const EFFECT_HELP_PAGES: Record<string, string> = {
  Amplify: 'amplify',
  'Pitch Bender': 'bender',
  'Frequency Band Splitter': 'bander',
  'Echo Chamber': 'chamber',
  'Channel Mixer': 'chanmix',
  Chorus: 'chorus',
  Convolution: 'convolve',
  Delay: 'delay',
  Distortion: 'distort',
  'Doppler Shifter': 'doppler',
  'DTMF Signals': 'dtmf',
  'Notch Filter': 'dtmffilt',
  'Dynamics Processing': 'dynamics',
  'Dynamic Delay': 'dyndelay',
  'Dynamic EQ': 'dyneq',
  Echo: 'echo',
  Envelope: 'envelope',
  'FFT Filter': 'filter',
  Flanger: 'flange',
  'Full Reverb': 'fullverb',
  'Hard Limiting': 'hardlimit',
  QuickVerb: 'litverb',
  'Multitap Delay': 'multitap',
  Music: 'music',
  'Click/Pop Eliminator': 'noclick',
  'Clip Restoration': 'noclip',
  'Hiss Reduction': 'nohiss',
  Noise: 'noise',
  'Noise Reduction': 'nonoise',
  Normalize: 'normal',
  'Pan/Expand': 'pan',
  'Parametric Equalizer': 'para',
  Reverb: 'reverb',
  'Stereo Field Rotate': 'rotate',
  'Scientific Filters': 'scifilt',
  'Graphic Phase Shifter': 'shifter',
  Statistics: 'stats',
  Stretch: 'stretch',
  'Sweeping Phaser': 'sweeper',
  Tones: 'tones',
  'Brainwave Synchronizer': 'wavesync',
  Vocoder: 'vocoder',
  'Envelope Follower': 'follower',
}

export const HELP_INDEX = 'index'
/** The search page, built by tools/build-help.ts rather than from a docs/help source. */
export const HELP_SEARCH = 'search'
/** The Edit View page, which Help > Overview opens. */
export const EDIT_VIEW_HELP = 'edit-view'
export const SILENCE_HELP = 'silence'
export const ADJUST_RATE_HELP = 'adjust-rate'
/** Edit Tempo and Set Tempo by Tapping. */
export const EDIT_TEMPO_HELP = 'edit-tempo'
/** Advanced Session Properties and the Metronome. */
export const SESSION_PROPS_HELP = 'session-props'
/** Options > Scripts & Batch Processing. */
export const SCRIPTS_HELP = 'scripts'
/** The Multitrack View, its windows and sessions. */
export const MULTITRACK_HELP = 'multitrack'
/** The Favorites menu and the Edit Favorites dialog. */
export const FAVORITES_HELP = 'favorites'
/** The Settings dialog. */
export const SETTINGS_HELP = 'settings'

/** Every page the app links to. */
export const HELP_PAGES: readonly string[] = [
  HELP_INDEX,
  EDIT_VIEW_HELP,
  SILENCE_HELP,
  ADJUST_RATE_HELP,
  EDIT_TEMPO_HELP,
  SESSION_PROPS_HELP,
  SCRIPTS_HELP,
  MULTITRACK_HELP,
  FAVORITES_HELP,
  SETTINGS_HELP,
  ...Object.values(EFFECT_HELP_PAGES),
]

/** The effect's help page, or null when it has none. */
export function helpPageFor(effect: string): string | null {
  return Object.hasOwn(EFFECT_HELP_PAGES, effect) ? EFFECT_HELP_PAGES[effect] : null
}

export function helpUrl(page: string): string {
  return `help/${page}.html`
}

type WindowOpen = (url: string, target: string, features: string) => unknown

/** Opens a help page in a new tab. */
export function openHelp(page: string, open: WindowOpen = (u, t, f) => window.open(u, t, f)): void {
  openLink(helpUrl(page), open)
}

/** The app's source code, which Help > Star on GitHub opens. */
export const REPO_URL = 'https://github.com/gregrickaby/cool-edit-pro'

/** The README, which Help > About This Project opens. */
export const README_URL = `${REPO_URL}#readme`

/** Where to report a bug, which Help > Report a Bug opens. */
export const ISSUES_URL = `${REPO_URL}/issues`

/** Opens a URL in a new tab, with no link back to the app. */
export function openLink(url: string, open: WindowOpen = (u, t, f) => window.open(u, t, f)): void {
  open(url, '_blank', 'noopener')
}
