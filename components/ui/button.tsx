import { cva } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";

const buttonVariants = cva("button", {
  variants: { variant: { primary: "button-primary", outline: "button-outline" } },
  defaultVariants: { variant: "primary" },
});

export function Button({ asChild, variant, className, ...props }: ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: "primary" | "outline";
}) {
  const Component = asChild ? Slot.Root : "button";
  return <Component className={buttonVariants({ variant, className })} {...props} />;
}
