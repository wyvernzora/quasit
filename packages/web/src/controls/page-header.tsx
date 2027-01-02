import { Fragment, type ReactNode, type Ref } from "react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../components/ui/breadcrumb.js";
import { cn } from "../components/ui/utils.js";

/** A step of the breadcrumb: a link to where it leads, a step that leads nowhere, or the page itself, the last. */
export interface Crumb {
  readonly label: string;
  readonly href?: string;
}

interface Props {
  readonly crumbs?: readonly Crumb[];
  readonly title: string;
  /** What the title stands for in full, when it is cut short. */
  readonly titleHint?: string;
  /** The title's element, for a screen that puts the focus on it. */
  readonly titleRef?: Ref<HTMLHeadingElement>;
  /** The chips beside the title. */
  readonly chips?: ReactNode;
  /** The buttons at the title row's end. */
  readonly actions?: ReactNode;
  /** The line under the title. */
  readonly sub?: ReactNode;
  /** What stands under the title in place of `sub`, for a line that changes into something else. */
  readonly children?: ReactNode;
}

/** The look of the line under the title. */
export const subLine = "max-w-[90ch] text-muted-foreground";

const titleLook = "text-[24px] font-bold tracking-[-0.01em] [overflow-wrap:anywhere]";

/** The top of a screen as the design draws it: the breadcrumb, the title row with its chips and actions, the sub-line. */
export function PageHeader({ crumbs, title, titleHint, titleRef, chips, actions, sub, children }: Props) {
  return (
    <header className="flex flex-col gap-1.5">
      {crumbs && (
        <Breadcrumb aria-label="Breadcrumb">
          <BreadcrumbList className="gap-1.5 text-[13px] text-muted-foreground sm:gap-1.5">
            {crumbs.map(({ label, href }, index) => (
              <Fragment key={index}>
                <BreadcrumbItem>
                  {index === crumbs.length - 1 ? (
                    <BreadcrumbPage className="text-foreground">{label}</BreadcrumbPage>
                  ) : href === undefined ? (
                    label
                  ) : (
                    <BreadcrumbLink
                      href={href}
                      className="font-medium text-muted-foreground underline underline-offset-2 hover:text-muted-foreground"
                    >
                      {label}
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
                {index < crumbs.length - 1 && <BreadcrumbSeparator>/</BreadcrumbSeparator>}
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 ref={titleRef} tabIndex={-1} title={titleHint} className={titleLook}>
          {title}
        </h1>
        {chips}
        {actions && <span className="flex-1" />}
        {actions}
      </div>
      {children ?? (sub && <p className={subLine}>{sub}</p>)}
    </header>
  );
}

/** A screen in the console's main area, padded and spaced as the design's; `className` adds to its look. */
export function Page({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn("flex min-h-full flex-col gap-3.5 px-6 pt-[18px] pb-7 @max-2xl:px-3", className)}
    >
      {children}
    </section>
  );
}
