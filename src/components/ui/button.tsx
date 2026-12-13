import * as React from "react";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Primary = orange fill, dark = navy fill (main page actions like "Apply leave"),
// secondary = outline, tertiary = text, danger. Height 48 on phones, 38 on web.
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[6px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-white shadow-sm hover:bg-primary-strong",
        dark: "bg-navy text-white shadow-sm hover:bg-navy-strong",
        secondary: "border border-border bg-surface text-fg shadow-sm hover:bg-subtle",
        tertiary: "text-primary hover:bg-primary-soft",
        danger: "bg-danger text-white shadow-sm hover:opacity-90",
        ghost: "text-fg-muted hover:bg-subtle hover:text-fg",
        soft: "bg-primary-soft text-primary hover:bg-primary hover:text-white",
      },
      size: {
        default: "h-12 px-4 text-[15px] lg:h-[38px] lg:text-sm",
        sm: "h-9 px-3 text-sm lg:h-8 lg:text-[13px]",
        icon: "h-11 w-11 lg:h-9 lg:w-9",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";
