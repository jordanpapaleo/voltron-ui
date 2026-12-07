// What Settings › Models does with connections, over a ChatBackend: test,
// save and remove, keeping the shared model sources (every picker) current.
// Ported from Forge's connections store.
import type { ErrorReporter } from "../../common/types";
import type { ChatBackend } from "../backend";
import { modelSources } from "../model-options";
import type { Connection, ConnectionCheck, ConnectionDraft, ConnectionView } from "../types";

export type { ErrorReporter };

export interface ConnectionActions {
  /** Lists a draft's models; null (reported) when the engine fails. */
  test(draft: ConnectionDraft): Promise<ConnectionCheck | null>;
  /** Saves and re-checks it; null (reported) on failure. */
  save(connection: Connection, key: string | null): Promise<ConnectionView | null>;
  /** False (reported) on failure. */
  remove(id: string): Promise<boolean>;
}

export function connectionActions(backend: ChatBackend, onError: ErrorReporter): ConnectionActions {
  const source = modelSources(backend);
  return {
    async test(draft) {
      try {
        return await backend.connectionTest(draft);
      } catch (e) {
        onError("Couldn't test the connection", e);
        return null;
      }
    },
    async save(connection, key) {
      try {
        const view = await backend.connectionSave(connection, key);
        const { views } = source.getState();
        const at = views.findIndex((v) => v.connection.id === view.connection.id);
        source.update({
          views: at < 0 ? [...views, view] : views.map((v, i) => (i === at ? view : v)),
        });
        void source.check(view.connection.id, onError);
        return view;
      } catch (e) {
        onError("Couldn't save the connection", e);
        return null;
      }
    },
    async remove(id) {
      try {
        await backend.connectionDelete(id);
        const { views, checks } = source.getState();
        const { [id]: _gone, ...rest } = checks;
        source.update({ views: views.filter((v) => v.connection.id !== id), checks: rest });
        return true;
      } catch (e) {
        onError("Couldn't remove the connection", e);
        return false;
      }
    },
  };
}
