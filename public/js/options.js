export const CATEGORIES = [['sermon', 'Sermon'], ['lecture', 'Lecture'], ['meeting', 'Meeting'], ['conference', 'Conference'], ['speech', 'Speech'], ['instructions', 'Verbal instructions'], ['interview', 'Interview'], ['learning', 'General learning'], ['other', 'Other']];
// Languages whose letters the built-in PDF font can print.
export const LANGUAGES = [['en', 'English'], ['sw', 'Swahili'], ['fr', 'French'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['auto', 'Detect automatically']];
export const label = (list, value) => list.find(([v]) => v === value)?.[1] || value;
