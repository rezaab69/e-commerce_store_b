import { createConfig } from '@sb/config/eslint';

// This package computes every amount, so the rule against arithmetic on amounts is lifted here.
export default createConfig({ tsconfigRootDir: import.meta.dirname, computesAmounts: true });
