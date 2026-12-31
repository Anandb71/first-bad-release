// Which cards this desk takes. This is the file to change when you run a desk of your own.

/**
 * The npm packages this desk takes cards about, such as ["pretty-bytes", "@scope/name"].
 * With an empty list it takes a card about any package.
 */
export const PACKAGES = [];

/** Whether this desk takes cards about a package. */
export const takes = (packageName, packages = PACKAGES) => !packages.length || packages.includes(packageName);

/** The same in words, for the page and the agents. */
export const tellPolicy = (packages = PACKAGES) => (packages.length ? `This desk takes cards about ${packages.join(", ")}.` : "This desk takes cards about any npm package.");
