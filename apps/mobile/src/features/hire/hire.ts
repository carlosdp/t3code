import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import * as Haptics from "expo-haptics";

import { isAppActive, subscribeAppState } from "../../lib/appState";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  clearComposerDraft,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  readComposerDraftResetGeneration,
  rememberComposerDraftSelection,
  retargetNewTaskDraft,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import { voiceInputAtom, voiceInputAvailableAtom } from "../voice-input/VoiceInputProvider";
import { readHireDestinations } from "./hire-destinations";
import { createHireSession } from "./hire-session";

const FEEL = {
  held: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  row: () => Haptics.selectionAsync(),
  edge: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid),
  taken: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
};

/** The app's one held New chat button. */
export const hireSession = createHireSession({
  available: () => appAtomRegistry.get(voiceInputAvailableAtom),
  voice: () => appAtomRegistry.get(voiceInputAtom).session,
  permission: { read: getRecordingPermissionsAsync, request: requestRecordingPermissionsAsync },
  onInactive: (listener) =>
    subscribeAppState(() => {
      if (!isAppActive()) listener();
    }),
  feel: (event) => void FEEL[event](),
  readDestinations: readHireDestinations,
  drafts: {
    create: ({ environmentId, id }) => ({
      draftKey: createNewTaskDraft({ environmentId, projectId: id }),
      metadata: makeTurnCommandMetadata(),
    }),
    retarget: (draftKey, { environmentId, id }) =>
      retargetNewTaskDraft(draftKey, { environmentId, projectId: id }),
    read: (draftKey) => getComposerDraftSnapshot(draftKey).text,
    write: (draftKey, text, selection) => {
      setComposerDraftText(draftKey, text);
      if (selection) rememberComposerDraftSelection(draftKey, text, selection);
    },
    clear: clearComposerDraft,
    generation: readComposerDraftResetGeneration,
  },
});
