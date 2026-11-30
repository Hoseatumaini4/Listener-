// Headings and labels of the final document, in the summary language.
export const LABELS = {
  en: {
    simple: 'Simple Summary', takeaways: 'Key Points to Remember', todo: 'What To Do Next', overview: 'Full Overview',
    timeline: 'Summary by Time', names: 'Names and Terms', numbers: 'Numbers and Facts', verify: 'Items to Verify',
    verifyTag: 'verify', verifyWhy: 'not found in the recognised speech',
    date: 'Date', category: 'Category', speaker: 'Speaker', language: 'Language', duration: 'Length',
    page: 'Page', of: 'of', minutes: 'min', locale: 'en-GB', langName: 'English',
    categories: { sermon: 'Sermon', lecture: 'Lecture', meeting: 'Meeting', conference: 'Conference', speech: 'Speech', instructions: 'Verbal instructions', interview: 'Interview', learning: 'General learning', other: 'Other' },
  },
  sw: {
    simple: 'Muhtasari Rahisi', takeaways: 'Mambo Muhimu ya Kukumbuka', todo: 'Hatua za Kufuata', overview: 'Muhtasari Kamili',
    timeline: 'Muhtasari kwa Muda', names: 'Majina na Istilahi', numbers: 'Nambari na Ukweli', verify: 'Mambo ya Kuhakiki',
    verifyTag: 'hakiki', verifyWhy: 'haikupatikana kwenye maneno yaliyotambuliwa',
    date: 'Tarehe', category: 'Aina', speaker: 'Mzungumzaji', language: 'Lugha', duration: 'Muda',
    page: 'Ukurasa', of: 'kati ya', minutes: 'dak', locale: 'sw-TZ', langName: 'Kiswahili',
    categories: { sermon: 'Mahubiri', lecture: 'Mhadhara', meeting: 'Mkutano', conference: 'Kongamano', speech: 'Hotuba', instructions: 'Maelekezo ya mdomo', interview: 'Mahojiano', learning: 'Kujifunza kwa jumla', other: 'Nyingine' },
  },
};
export const labelsFor = (lang) => LABELS[lang] || LABELS.en;
