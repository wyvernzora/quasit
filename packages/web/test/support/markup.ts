import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const entities: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };

export const markup = <Props extends object>(component: ComponentType<Props>, props: Props) =>
  renderToStaticMarkup(createElement(component, props));

/** What the markup reads as, with a space where an element starts or ends. */
export const textOf = (html: string) =>
  html
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/&([^;]+);/g, (whole, name: string) => entities[name] ?? whole)
    .replaceAll(/ +/g, " ");

/** The opening tag of the button that reads `label`. */
export const buttonTag = (html: string, label: string) =>
  [...html.matchAll(/(<button[^>]*>)(.*?)<\/button>/g)].find(
    ([, , inner]) => textOf(inner ?? "").trim() === label,
  )?.[1];
