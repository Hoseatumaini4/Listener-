// TEST DATA ONLY. Never imported by the application.
export const SPEECH = [
  'Um, so, Professor Joseph explained that the National Panel Survey, uh, conducted by the National Bureau of Statistics, helps us understand household welfare in Tanzania.',
  'You know, because it follows the same households, it shows how welfare changes over time. In 2019 the sample was 1,184 households.',
  'So please, before Friday, read chapter three and write down two questions.',
];
// Reply of the stand-in AI for ONE MINUTE of speech. "4500" and "World Bank" were never said:
// the checker must flag both.
export const MINUTE = {
  summary: 'The National Panel Survey follows the same households to show how welfare changes over time.',
  points: ['The 2019 sample was 1,184 households, later 4500.'],
  names: ['Professor Joseph', 'National Bureau of Statistics', 'World Bank'],
  numbers: ['1,184 households in 2019'],
  unclear: [],
};
export const MERGED = {
  title: 'Panel surveys and welfare',
  summary: 'Over these minutes the speaker explained why following the same households matters.',
  points: ['Following the same households shows change.', 'Read chapter three before Friday.'],
};
export const FINAL = {
  simple_summary: 'The talk is about a survey. The survey visits the same homes again and again. This shows how life changes over time.',
  key_takeaways: ['Panel surveys follow the same households.', 'This shows change over time.'],
  what_to_do: ['Read chapter three before Friday.'],
  speaker: 'Professor Joseph',
  extra_sections: [{ heading: 'Examples', items: ['The National Panel Survey.'] }],
};
