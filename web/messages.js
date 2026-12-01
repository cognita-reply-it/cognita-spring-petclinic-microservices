// Validation codes used by the clinic services and the browser forms.
const english = {
  required: 'is required',
  notFound: 'has not been found',
  duplicate: 'is already in use',
  nonNumeric: 'must be all numeric',
  duplicateFormSubmission: 'Duplicate form submission is not allowed',
  'typeMismatch.date': 'invalid date',
  'typeMismatch.birthDate': 'invalid date',
};

const german = {
  required: 'muss angegeben werden',
  notFound: 'wurde nicht gefunden',
  duplicate: 'ist bereits vergeben',
  nonNumeric: 'darf nur numerisch sein',
  duplicateFormSubmission: 'Wiederholtes Absenden des Formulars ist nicht erlaubt',
  'typeMismatch.date': 'ungültiges Datum',
  'typeMismatch.birthDate': 'ungültiges Datum',
};

export function message(code) {
  const bundle = navigator.language.toLowerCase().startsWith('de') ? german : english;
  return Object.hasOwn(bundle, code) ? bundle[code] : code;
}
