/** Round 11 (F5, 26.8): contact is a person's name (the item's name) and e-mail address (the value). Its own module (round 13) so the string tables can name the kinds without importing saved.ts, which imports the strings. */
export type SavedKind = 'email' | 'tel' | 'code' | 'number' | 'text' | 'contact'
