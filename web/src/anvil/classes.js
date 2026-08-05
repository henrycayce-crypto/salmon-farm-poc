import { cx } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'

/** A utility function to merge/normalize class names in one pass (Anvil's `classes`). */
export default function classes(...args) {
  return twMerge(cx(args))
}
