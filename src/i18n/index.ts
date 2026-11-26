import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import bn from './bn.json';
import en from './en.json';

/** Bangla is the default; English is the second language. All UI text goes through t(). */
void i18n.use(initReactI18next).init({
  resources: { bn: { translation: bn }, en: { translation: en } },
  lng: 'bn',
  fallbackLng: 'bn',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
