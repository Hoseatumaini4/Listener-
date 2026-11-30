export const CATEGORIES = [['sermon', 'Sermon', 'cross'], ['lecture', 'Lecture', 'book'], ['meeting', 'Meeting', 'users'], ['conference', 'Conference', 'stage'], ['speech', 'Speech', 'megaphone'], ['instructions', 'Instructions', 'checklist'], ['interview', 'Interview', 'chat'], ['learning', 'Learning', 'sparkles'], ['other', 'Other', 'file']];
export const catIcon = (v) => CATEGORIES.find(([c]) => c === v)?.[2] || 'file';
// Languages whose letters the built-in PDF font can print.
export const LANGUAGES = [['en', 'English'], ['sw', 'Swahili'], ['fr', 'French'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['auto', 'Detect automatically']];
// The language of the summary. Only these two are supported.
export const SUMMARY_LANGUAGES = [['en', 'English'], ['sw', 'Kiswahili']];
export const label = (list, value) => list.find(([v]) => v === value)?.[1] || value;
