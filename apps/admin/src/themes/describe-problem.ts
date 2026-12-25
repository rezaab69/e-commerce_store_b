// The problem of a setting's value in words, for the theme settings page and the editor's inspector.
import { useTranslations } from 'use-intl';

import type { SettingProblem } from './settings-values.ts';

export function useDescribeProblem(): (problem: SettingProblem) => string {
  const t = useTranslations('admin.themes.settingsForm.problems');
  return (problem) => {
    switch (problem.code) {
      case 'invalid_format':
        return t('invalidFormat');
      case 'video_host':
        return t('videoHost');
      case 'css_not_allowed':
        return problem.construct === 'url()'
          ? t('cssAddress')
          : t('cssNotAllowed', { construct: problem.construct });
      case 'too_long':
        return t('tooLong', { maximum: problem.maximum });
      case 'too_big':
        return t('tooBig', { maximum: problem.maximum });
      case 'too_many':
        return t('tooMany', { maximum: problem.maximum });
      case 'too_small':
        return t('tooSmall', { minimum: problem.minimum });
      case 'not_on_step':
        return t('notOnStep', { step: problem.step });
    }
  };
}
