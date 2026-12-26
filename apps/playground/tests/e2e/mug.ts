export const MUG = `units("mm")
body = cyl(40, 95, z0=0) | cut(cyl(36, 95, z0=4)) | mat("clay", color=(0.9, 0.88, 0.82))
handle = torus(24, 5) | rot(90, 0, 0) | move(52, 0, 50) | mat("glaze", color=(0.9, 0.88, 0.82))
spoon = box(8, 120, 3, z0=0) | move(-80, 0, 0) | mat("steel", color=(0.7, 0.7, 0.72))
`;
