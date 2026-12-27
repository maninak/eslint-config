<script setup lang="ts">
function read(): string {
  return LABEL + late
}
const late = LABEL
switch (LABEL) {
  default:
}
</script>

<script lang="ts">
export const LABEL = 'x'
</script>

<template>
  <p>{{ read() }}</p>
</template>
