import { useRef, useState } from "react";
import type { OpenTarget } from "./editor-types";
import { SymbolPicker, type PickItem } from "./SymbolPicker";

export type Picker = {
  title: string;
  empty: string;
  /** Undefined while the server is still answering. */
  items?: PickItem[];
};

/**
 * The list the language server's answers pop up, and a pick that opens its
 * place. `loadingText` is what the server is busy with, when it is.
 */
export function useLspPicker(
  onOpen: (target: OpenTarget) => void,
  loadingText?: string,
) {
  const [picker, setPicker] = useState<Picker>();
  const request = useRef(0);
  const nextRequest = () => ++request.current;
  const isCurrent = (token: number) => token === request.current;

  const show = (next: Picker, token?: number) => {
    if (token !== undefined && !isCurrent(token)) return;
    if (token === undefined) request.current++;
    setPicker(next);
  };

  const jump = (item: PickItem, token?: number) => {
    if (token !== undefined && !isCurrent(token)) return;
    request.current++;
    setPicker(undefined);
    onOpen({
      path: item.path,
      line: item.line,
      column: item.column,
      outside: item.outside,
    });
  };

  const close = () => {
    request.current++;
    setPicker(undefined);
  };

  const view = picker && (
    <SymbolPicker
      title={picker.title}
      items={picker.items}
      loading={!picker.items}
      loadingText={loadingText}
      empty={picker.empty}
      onPick={(item) => jump(item)}
      onClose={close}
    />
  );
  return { nextRequest, isCurrent, show, jump, view };
}
