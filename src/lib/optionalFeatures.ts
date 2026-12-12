import { createContext, useContext } from 'react';

export interface OptionalFeatures {
  workspaces: boolean;
  todos: boolean;
}

// Standalone tests mount chat/session components without App; keep actions
// enabled unless App explicitly provides the server-backed feature flags.
const DEFAULT_OPTIONAL_FEATURES: OptionalFeatures = { workspaces: true, todos: true };

export const OptionalFeaturesContext = createContext<OptionalFeatures>(DEFAULT_OPTIONAL_FEATURES);

export function useOptionalFeatures(): OptionalFeatures {
  return useContext(OptionalFeaturesContext);
}
