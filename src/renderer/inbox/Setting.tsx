import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Config } from "../../shared/types";

/** The saved settings, and a way to change some of them that shows at once. */
export function useSettings() {
  const queryClient = useQueryClient();
  const { data: settings } = useQuery({
    queryKey: ["general-config"],
    queryFn: async (): Promise<Config> => {
      const result = await window.api.settings.get();
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
  });
  const save = async (changes: Partial<Config>) => {
    queryClient.setQueryData<Config>(
      ["general-config"],
      (saved) => saved && { ...saved, ...changes },
    );
    await window.api.settings.set(changes);
  };
  return { settings, save };
}

interface SettingProps {
  name: string;
  /** Only for what the name and the choices don't already say. */
  about?: ReactNode;
  children?: ReactNode;
}

export function Setting({ name, about, children }: SettingProps) {
  return (
    <section className="inbox-setting">
      <h2>{name}</h2>
      <div>
        {children}
        {about && <p>{about}</p>}
      </div>
    </section>
  );
}

interface ChoiceProps<T> {
  name: string;
  about?: ReactNode;
  options: ReadonlyArray<readonly [value: T, label: string]>;
  value: T;
  onChange: (value: T) => void;
}

/** A setting with a few possible answers, all of them in view. */
export function Choice<T extends string | number | boolean>({
  name,
  about,
  options,
  value,
  onChange,
}: ChoiceProps<T>) {
  return (
    <Setting name={name} about={about}>
      <div className="inbox-options" role="group" aria-label={name}>
        {options.map(([option, label]) => (
          <button key={label} aria-pressed={option === value} onClick={() => onChange(option)}>
            {label}
          </button>
        ))}
      </div>
    </Setting>
  );
}

const ON_OFF = [
  [true, "On"],
  [false, "Off"],
] as const;

export function OnOff(props: Omit<ChoiceProps<boolean>, "options">) {
  return <Choice {...props} options={ON_OFF} />;
}

interface FieldProps {
  name: string;
  about?: ReactNode;
  value: string;
  placeholder?: string;
  isSecret?: boolean;
  onSave: (value: string) => void;
}

/** A setting to type. It's saved on Enter, and when you leave it. */
export function Field({ name, about, value, placeholder, isSecret, onSave }: FieldProps) {
  return (
    <Setting name={name} about={about}>
      <input
        key={value}
        type={isSecret ? "password" : "text"}
        aria-label={name}
        defaultValue={value}
        placeholder={placeholder}
        spellCheck={false}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        onBlur={(event) => {
          const typed = event.currentTarget.value.trim();
          if (typed !== value) onSave(typed);
        }}
      />
    </Setting>
  );
}

interface LongTextProps {
  name: string;
  about?: ReactNode;
  value: string;
  /** What it says until someone changes it. */
  original: string;
  children?: ReactNode;
  onSave: (value: string) => void;
}

/** Saved by a button, because the AI then goes through the mail again. */
export function LongText({ name, about, value, original, children, onSave }: LongTextProps) {
  const [text, setText] = useState(value);
  return (
    <Setting name={name} about={about}>
      <textarea
        aria-label={name}
        value={text}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="inbox-options">
        {text !== value && (
          <button className="inbox-primary" onClick={() => onSave(text)}>
            Save
          </button>
        )}
        {text !== original && <button onClick={() => setText(original)}>Reset</button>}
        {children}
      </div>
    </Setting>
  );
}
