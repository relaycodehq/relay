import { useEffect, useId, useRef, useState } from "react";
import { projectNameSchema, threadTitleSchema } from "../../shared/projects";
import { projectGroupNameSchema } from "../../shared/project-folders";
import "./name-input.css";

type NameSchema =
  | typeof projectGroupNameSchema
  | typeof projectNameSchema
  | typeof threadTitleSchema;

/** Inline name field for naming a group, or renaming a project or thread, in place. */
export function NameInput({
  label,
  initial = "",
  schema = projectGroupNameSchema,
  placeholder = "Group name",
  className = "sb-group-input",
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  schema?: NameSchema;
  placeholder?: string;
  className?: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  // A menu that started this field hands focus back to whatever it last
  // remembered as it closes, in the same task the field mounted in.
  const settling = useRef(true);
  useEffect(() => {
    const frame = requestAnimationFrame(() => (settling.current = false));
    return () => cancelAnimationFrame(frame);
  }, []);
  const parsed = schema.safeParse(value);
  const invalid = !!value.trim() && !parsed.success;
  const errorId = useId();
  const finish = (commit: boolean) => {
    if (done.current) return;
    if (commit && parsed.success && parsed.data !== initial) {
      done.current = true;
      onSubmit(parsed.data);
    } else if (!commit || !invalid) {
      done.current = true;
      onCancel();
    }
  };
  return (
    <div className={`${className} name-input`}>
      <input
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        maxLength={
          schema === threadTitleSchema
            ? 120
            : schema === projectNameSchema
              ? 80
              : 60
        }
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") finish(true);
          if (e.key === "Escape") { e.stopPropagation(); finish(false); }
        }}
        onBlur={(e) => {
          if (settling.current) {
            const input = e.currentTarget;
            queueMicrotask(() => input.isConnected && input.focus());
            return;
          }
          if (!invalid) return finish(true);
          done.current = true;
          onCancel();
        }}
      />
      {invalid && (
        <p id={errorId} className="name-input-error" role="alert">
          {parsed.error?.issues[0].message}
        </p>
      )}
    </div>
  );
}
