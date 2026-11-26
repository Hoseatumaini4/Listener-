// TEST DATA ONLY. Never imported by the application.
export const SPEECH = [
  'Um, so, Professor Joseph explained that the National Panel Survey, uh, conducted by the National Bureau of Statistics, helps us understand household welfare in Tanzania.',
  'You know, because it follows the same households, it shows how welfare changes over time. In 2019 the sample was 1,184 households.',
  'So please, before Friday, read chapter three and write down two questions.',
];
export const ANALYSIS = {
  units: [{
    segment_ids: [0, 1], topic_id: null, topic: 'National Panel Survey and household welfare',
    central_idea: 'The National Panel Survey helps explain household welfare in Tanzania.',
    supporting_ideas: ['It follows the same households'], explanation: 'Repeat visits show change over time.',
    note_content: [
      { kind: 'explanation', text: 'The National Panel Survey, conducted by the National Bureau of Statistics, follows the same households to show how welfare changes over time.' },
      // 4500 and Dodoma were never said: the checker must flag both.
      { kind: 'idea', text: 'The 2019 sample was 1,184 households, later 4500 in Dodoma.' },
    ],
    entities: [{ name: 'Professor Joseph', type: 'person' }, { name: 'National Bureau of Statistics', type: 'organisation' }, { name: 'World Bank', type: 'organisation' }],
    numerical_facts: ['1,184 households in 2019'], references: [], importance: 'high', confidence: 'high', uncertain: [],
  }],
  revisions: [],
};
export const SYNTHESIS = {
  central_theme: 'Panel data helps explain household welfare in Tanzania.',
  executive_summary: ['The talk explained why following the same households matters.'],
  speaker: 'Professor Joseph', key_arguments: ['Following the same households shows change.'],
  principles_and_insights: ['Measure change using the same households.'], connections: [],
  category_sections: [{ heading: 'Examples', items: ['The National Panel Survey.'] }],
  conclusions: ['Panel surveys show welfare over time.'], action_points: ['Read chapter three before Friday.'],
  unresolved_questions: [], reflection_questions: ['What could change household welfare?'],
};
