/** Install each subsystem on the class prototype, including its computed properties. */
export function installRendererMethods(prototype: object, ...groups: object[]) {
  for (const group of groups) {
    const descriptors = Object.getOwnPropertyDescriptors(group);
    for (const descriptor of Object.values(descriptors)) descriptor.enumerable = false;
    Object.defineProperties(prototype, descriptors);
  }
}
